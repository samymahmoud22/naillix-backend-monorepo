import { randomBytes } from 'node:crypto';
import { BadRequestException, Injectable, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Prisma } from '@prisma/client';
import * as argon2 from 'argon2';
import type { EnvConfig } from '../../common/config/env.validation';
import { PrismaService } from '../../common/prisma/prisma.service';

@Injectable()
export class PasswordService implements OnModuleInit {
  private dummyHashPromise: Promise<string> | null = null;

  constructor(
    private readonly configService: ConfigService<EnvConfig, true>,
    private readonly prismaService: PrismaService,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.getDummyHash();
  }

  private getArgon2Options(): argon2.Options {
    return {
      type: argon2.argon2id,
      memoryCost: this.configService.get('ARGON2_MEMORY_COST_KIB', { infer: true }),
      timeCost: this.configService.get('ARGON2_TIME_COST', { infer: true }),
      parallelism: 1,
    };
  }

  private getDummyHash(): Promise<string> {
    if (!this.dummyHashPromise) {
      const ephemeralValue = randomBytes(32).toString('hex');
      this.dummyHashPromise = argon2.hash(ephemeralValue, this.getArgon2Options());
    }
    return this.dummyHashPromise;
  }

  async hashPassword(plainPassword: string): Promise<string> {
    return argon2.hash(plainPassword, this.getArgon2Options());
  }

  async verifyPassword(passwordHash: string, candidatePassword: string): Promise<boolean> {
    try {
      return await argon2.verify(passwordHash, candidatePassword);
    } catch {
      return false;
    }
  }

  /**
   * Equalizes timing when verifying credentials for nonexistent or OAuth-only accounts
   * to prevent timing-based account enumeration.
   */
  async verifyAgainstDummyHash(candidatePassword: string): Promise<void> {
    const dummyHash = await this.getDummyHash();
    await this.verifyPassword(dummyHash, candidatePassword);
  }

  validatePasswordPolicy(password: string, confirmPassword?: string): void {
    const minLen = this.configService.get('PASSWORD_MIN_LENGTH', { infer: true });
    const maxLen = this.configService.get('PASSWORD_MAX_LENGTH', { infer: true });

    if (confirmPassword !== undefined && password !== confirmPassword) {
      throw new BadRequestException('Passwords do not match');
    }

    const violations: string[] = [];
    if (password.length < minLen) {
      violations.push(`Password must be at least ${minLen} characters long`);
    }
    if (password.length > maxLen) {
      violations.push(`Password must not exceed ${maxLen} characters`);
    }
    if (!/[A-Z]/.test(password)) {
      violations.push('Password must contain at least one uppercase letter');
    }
    if (!/[a-z]/.test(password)) {
      violations.push('Password must contain at least one lowercase letter');
    }
    if (!/[0-9]|[^A-Za-z0-9]/.test(password)) {
      violations.push('Password must contain at least one number or symbol');
    }

    if (violations.length > 0) {
      throw new BadRequestException({
        statusCode: 400,
        error: 'WEAK_PASSWORD',
        message: violations,
      });
    }
  }

  async assertNotReusedPassword(
    userId: string,
    currentPasswordHash: string | null,
    candidateNewPassword: string,
    tx?: Prisma.TransactionClient,
  ): Promise<void> {
    const historyLimit = this.configService.get('PASSWORD_HISTORY_LIMIT', { infer: true });
    const db = tx ?? this.prismaService;

    const historyRecords = await db.passwordHistory.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: historyLimit,
      select: { passwordHash: true },
    });

    const hashesToCheck = new Set<string>();
    if (currentPasswordHash) {
      hashesToCheck.add(currentPasswordHash);
    }
    for (const record of historyRecords) {
      hashesToCheck.add(record.passwordHash);
    }

    for (const oldHash of hashesToCheck) {
      const isMatch = await this.verifyPassword(oldHash, candidateNewPassword);
      if (isMatch) {
        throw new BadRequestException(
          'Your new password must be different from previously used passwords',
        );
      }
    }
  }
}
