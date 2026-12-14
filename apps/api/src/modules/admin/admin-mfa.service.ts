import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, UserRole } from '@prisma/client';
import type { EnvConfig } from '../../common/config/env.validation';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { PrismaService } from '../../common/prisma/prisma.service';
import { RedisService } from '../../common/redis/redis.service';
import { PasswordService } from '../auth/password.service';
import { buildOtpAuthUri, generateTotpSecret, verifyTotpCode } from './totp.util';

const MAX_FAILED_MFA_ATTEMPTS = 5;
const MFA_LOCKOUT_MS = 15 * 60 * 1000;
const RECOVERY_CODES_COUNT = 8;

@Injectable()
export class AdminMfaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly configService: ConfigService<EnvConfig, true>,
    private readonly passwordService: PasswordService,
  ) {}

  private deriveEncryptionKey(): Buffer {
    const raw =
      this.configService.get('DATA_ENCRYPTION_KEY', { infer: true }) ||
      this.configService.get('JWT_ACCESS_SECRET', { infer: true }) ||
      'dev-only-naillix-mfa-key-never-use-in-prod';
    return createHash('sha256').update(`naillix:admin-mfa:${raw}`).digest();
  }

  private encryptSecret(plaintext: string): string {
    const key = this.deriveEncryptionKey();
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const enc = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `v1:${iv.toString('hex')}:${tag.toString('hex')}:${enc.toString('hex')}`;
  }

  private decryptSecret(ciphertext: string): string {
    const parts = ciphertext.split(':');
    if (parts.length !== 4 || parts[0] !== 'v1') {
      throw new Error('Invalid MFA secret ciphertext format');
    }
    const key = this.deriveEncryptionKey();
    const iv = Buffer.from(parts[1], 'hex');
    const tag = Buffer.from(parts[2], 'hex');
    const data = Buffer.from(parts[3], 'hex');
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  }

  private hashRecoveryCode(code: string): string {
    return createHash('sha256')
      .update(
        code
          .trim()
          .toUpperCase()
          .replace(/[^A-Z0-9]/g, ''),
      )
      .digest('hex');
  }

  private stepUpKey(userId: string, sessionId: string): string {
    return `mfa:verified:${userId}:${sessionId}`;
  }

  private getStepUpTtlSec(): number {
    return this.configService.get('ADMIN_MFA_STEPUP_TTL_SEC', { infer: true });
  }

  async getStatus(actor: AuthenticatedUser): Promise<{
    isEnabled: boolean;
    enrolledAt: Date | null;
    lastVerifiedAt: Date | null;
    remainingRecoveryCodes: number;
    sessionStepUpActive: boolean;
  }> {
    const [cred, remainingCodes, stepUp] = await Promise.all([
      this.prisma.adminMfaCredential.findUnique({
        where: { userId: actor.id },
        select: { isEnabled: true, enrolledAt: true, lastVerifiedAt: true },
      }),
      this.prisma.adminMfaRecoveryCode.count({
        where: { userId: actor.id, usedAt: null },
      }),
      this.redis.get(this.stepUpKey(actor.id, actor.sessionId)),
    ]);

    return {
      isEnabled: cred?.isEnabled ?? false,
      enrolledAt: cred?.enrolledAt ?? null,
      lastVerifiedAt: cred?.lastVerifiedAt ?? null,
      remainingRecoveryCodes: remainingCodes,
      sessionStepUpActive: Boolean(stepUp),
    };
  }

  async beginEnrollment(
    actor: AuthenticatedUser,
    ipAddress?: string | null,
  ): Promise<{ secret: string; otpauthUri: string; issuer: string }> {
    if (actor.role !== UserRole.admin) {
      throw new ForbiddenException('Administrator role required for MFA enrollment');
    }

    const existing = await this.prisma.adminMfaCredential.findUnique({
      where: { userId: actor.id },
      select: { isEnabled: true },
    });
    if (existing?.isEnabled) {
      throw new ConflictException('MFA is already enabled for this administrator account');
    }

    const secret = generateTotpSecret(20);
    const ciphertext = this.encryptSecret(secret);

    await this.prisma.executeInTransaction(async (tx) => {
      await tx.adminMfaCredential.upsert({
        where: { userId: actor.id },
        create: {
          userId: actor.id,
          secretCiphertext: ciphertext,
          isEnabled: false,
          failedAttempts: 0,
          lockedUntil: null,
        },
        update: {
          secretCiphertext: ciphertext,
          isEnabled: false,
          enrolledAt: null,
          lastUsedStep: null,
          failedAttempts: 0,
          lockedUntil: null,
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: actor.id,
          actorRole: actor.role,
          action: 'admin.mfa_enrollment_started',
          targetType: 'user',
          targetId: actor.id,
          ipAddress: ipAddress?.slice(0, 45) ?? null,
        },
      });
    });

    const issuer = 'Naillix Admin';
    return {
      secret,
      otpauthUri: buildOtpAuthUri(issuer, actor.email, secret),
      issuer,
    };
  }

  async confirmEnrollment(
    actor: AuthenticatedUser,
    code: string,
    ipAddress?: string | null,
  ): Promise<{ enabled: true; recoveryCodes: string[] }> {
    const cred = await this.prisma.adminMfaCredential.findUnique({
      where: { userId: actor.id },
      select: { secretCiphertext: true, isEnabled: true },
    });
    if (!cred) {
      throw new BadRequestException('MFA enrollment has not been initiated');
    }
    if (cred.isEnabled) {
      throw new ConflictException('MFA is already enabled');
    }

    const secret = this.decryptSecret(cred.secretCiphertext);
    const verification = verifyTotpCode(secret, code.trim());
    if (!verification.valid || verification.matchedStep === null) {
      throw new UnauthorizedException('Invalid TOTP verification code');
    }

    const recoveryCodes: string[] = [];
    for (let i = 0; i < RECOVERY_CODES_COUNT; i += 1) {
      const raw = randomBytes(5).toString('hex').toUpperCase();
      recoveryCodes.push(`${raw.slice(0, 5)}-${raw.slice(5, 10)}`);
    }

    const now = new Date();
    await this.prisma.executeInTransaction(async (tx) => {
      await tx.adminMfaCredential.update({
        where: { userId: actor.id },
        data: {
          isEnabled: true,
          enrolledAt: now,
          lastVerifiedAt: now,
          lastUsedStep: BigInt(verification.matchedStep!),
          failedAttempts: 0,
          lockedUntil: null,
        },
      });

      await tx.adminMfaRecoveryCode.deleteMany({ where: { userId: actor.id } });
      await tx.adminMfaRecoveryCode.createMany({
        data: recoveryCodes.map((c) => ({
          userId: actor.id,
          codeHash: this.hashRecoveryCode(c),
        })),
      });

      await tx.auditLog.create({
        data: {
          actorId: actor.id,
          actorRole: actor.role,
          action: 'admin.mfa_enrolled',
          targetType: 'user',
          targetId: actor.id,
          ipAddress: ipAddress?.slice(0, 45) ?? null,
          metadata: { recoveryCodesIssued: RECOVERY_CODES_COUNT } satisfies Prisma.InputJsonObject,
        },
      });
    });

    await this.redis.setWithTtl(
      this.stepUpKey(actor.id, actor.sessionId),
      now.toISOString(),
      this.getStepUpTtlSec(),
    );

    return { enabled: true, recoveryCodes };
  }

  async verifyChallenge(
    actor: AuthenticatedUser,
    code: string,
    ipAddress?: string | null,
  ): Promise<{ verified: true; validForSeconds: number }> {
    const cred = await this.prisma.adminMfaCredential.findUnique({
      where: { userId: actor.id },
      select: {
        secretCiphertext: true,
        isEnabled: true,
        lastUsedStep: true,
        failedAttempts: true,
        lockedUntil: true,
      },
    });
    if (!cred || !cred.isEnabled) {
      throw new BadRequestException('MFA is not enabled for this account');
    }

    const now = new Date();
    if (cred.lockedUntil && cred.lockedUntil > now) {
      throw new ForbiddenException('MFA verification is temporarily locked due to failed attempts');
    }

    const secret = this.decryptSecret(cred.secretCiphertext);
    const verification = verifyTotpCode(secret, code.trim());

    if (!verification.valid || verification.matchedStep === null) {
      const nextAttempts = cred.failedAttempts + 1;
      const lockedUntil =
        nextAttempts >= MAX_FAILED_MFA_ATTEMPTS ? new Date(now.getTime() + MFA_LOCKOUT_MS) : null;
      await this.prisma.executeInTransaction(async (tx) => {
        await tx.adminMfaCredential.update({
          where: { userId: actor.id },
          data: {
            failedAttempts: nextAttempts,
            lockedUntil,
          },
        });
        await tx.auditLog.create({
          data: {
            actorId: actor.id,
            actorRole: actor.role,
            action: 'admin.mfa_failed',
            targetType: 'user',
            targetId: actor.id,
            ipAddress: ipAddress?.slice(0, 45) ?? null,
            metadata: {
              failedAttempts: nextAttempts,
              locked: Boolean(lockedUntil),
            } satisfies Prisma.InputJsonObject,
          },
        });
      });
      throw new UnauthorizedException('Invalid TOTP verification code');
    }

    // Strict TOTP replay prevention: step must be strictly greater than lastUsedStep
    if (cred.lastUsedStep !== null && BigInt(verification.matchedStep) <= cred.lastUsedStep) {
      throw new ConflictException('This TOTP code has already been used; wait for the next code');
    }

    await this.prisma.executeInTransaction(async (tx) => {
      await tx.adminMfaCredential.update({
        where: { userId: actor.id },
        data: {
          lastVerifiedAt: now,
          lastUsedStep: BigInt(verification.matchedStep!),
          failedAttempts: 0,
          lockedUntil: null,
        },
      });
      await tx.auditLog.create({
        data: {
          actorId: actor.id,
          actorRole: actor.role,
          action: 'admin.mfa_verified',
          targetType: 'user',
          targetId: actor.id,
          ipAddress: ipAddress?.slice(0, 45) ?? null,
        },
      });
    });

    const ttlSec = this.getStepUpTtlSec();
    await this.redis.setWithTtl(
      this.stepUpKey(actor.id, actor.sessionId),
      now.toISOString(),
      ttlSec,
    );

    return { verified: true, validForSeconds: ttlSec };
  }

  async verifyRecoveryCode(
    actor: AuthenticatedUser,
    recoveryCode: string,
    ipAddress?: string | null,
  ): Promise<{ verified: true; validForSeconds: number; remainingRecoveryCodes: number }> {
    const cred = await this.prisma.adminMfaCredential.findUnique({
      where: { userId: actor.id },
      select: { isEnabled: true, lockedUntil: true },
    });
    if (!cred || !cred.isEnabled) {
      throw new BadRequestException('MFA is not enabled for this account');
    }
    const now = new Date();
    if (cred.lockedUntil && cred.lockedUntil > now) {
      throw new ForbiddenException('MFA verification is temporarily locked due to failed attempts');
    }

    const codeHash = this.hashRecoveryCode(recoveryCode);
    const remaining = await this.prisma.executeInTransaction(async (tx) => {
      // Atomic single-use claim on unused code
      const claimed = await tx.adminMfaRecoveryCode.updateMany({
        where: { userId: actor.id, codeHash, usedAt: null },
        data: { usedAt: now },
      });
      if (claimed.count !== 1) {
        throw new UnauthorizedException('Invalid or already-used recovery code');
      }

      await tx.adminMfaCredential.update({
        where: { userId: actor.id },
        data: { lastVerifiedAt: now, failedAttempts: 0, lockedUntil: null },
      });

      await tx.auditLog.create({
        data: {
          actorId: actor.id,
          actorRole: actor.role,
          action: 'admin.mfa_recovery_used',
          targetType: 'user',
          targetId: actor.id,
          ipAddress: ipAddress?.slice(0, 45) ?? null,
        },
      });

      return tx.adminMfaRecoveryCode.count({
        where: { userId: actor.id, usedAt: null },
      });
    });

    const ttlSec = this.getStepUpTtlSec();
    await this.redis.setWithTtl(
      this.stepUpKey(actor.id, actor.sessionId),
      now.toISOString(),
      ttlSec,
    );

    return { verified: true, validForSeconds: ttlSec, remainingRecoveryCodes: remaining };
  }

  async disableMfa(
    actor: AuthenticatedUser,
    currentPassword: string,
    ipAddress?: string | null,
  ): Promise<{ disabled: true }> {
    await this.assertRecentMfaIfEnrolled(actor);

    const user = await this.prisma.user.findUnique({
      where: { id: actor.id },
      select: { passwordHash: true },
    });
    if (!user?.passwordHash) {
      throw new ForbiddenException('Password verification is required to disable MFA');
    }
    const ok = await this.passwordService.verifyPassword(user.passwordHash, currentPassword);
    if (!ok) {
      throw new UnauthorizedException('Current password is incorrect');
    }

    await this.prisma.executeInTransaction(async (tx) => {
      await tx.adminMfaCredential.deleteMany({ where: { userId: actor.id } });
      await tx.adminMfaRecoveryCode.deleteMany({ where: { userId: actor.id } });
      await tx.auditLog.create({
        data: {
          actorId: actor.id,
          actorRole: actor.role,
          action: 'admin.mfa_disabled',
          targetType: 'user',
          targetId: actor.id,
          ipAddress: ipAddress?.slice(0, 45) ?? null,
        },
      });
    });

    await this.redis.del(this.stepUpKey(actor.id, actor.sessionId)).catch(() => undefined);
    return { disabled: true };
  }

  /**
   * Enforces recent MFA step-up verification when:
   * - The administrator has MFA enrolled (`isEnabled = true`), OR
   * - `ADMIN_MFA_REQUIRED=true` (enforced in production).
   */
  async assertRecentMfaIfEnrolled(actor: AuthenticatedUser): Promise<void> {
    const mfaRequiredGlobal = this.configService.get('ADMIN_MFA_REQUIRED', { infer: true });
    const cred = await this.prisma.adminMfaCredential.findUnique({
      where: { userId: actor.id },
      select: { isEnabled: true },
    });

    const isEnrolled = cred?.isEnabled ?? false;
    if (!isEnrolled && !mfaRequiredGlobal) {
      return;
    }
    if (!isEnrolled && mfaRequiredGlobal) {
      throw new ForbiddenException(
        'Administrator MFA enrollment is required before performing this sensitive action',
      );
    }

    const verified = await this.redis.get(this.stepUpKey(actor.id, actor.sessionId));
    if (!verified) {
      throw new ForbiddenException(
        'Recent MFA verification is required for this sensitive administrative operation',
      );
    }
  }
}
