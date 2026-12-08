import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  InternalServerErrorException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OtpPurpose, Prisma } from '@prisma/client';
import type { EnvConfig } from '../../common/config/env.validation';
import { PrismaService } from '../../common/prisma/prisma.service';
import { RedisService } from '../../common/redis/redis.service';

export interface PasswordResetTokenPayload {
  userId: string;
  email: string;
}

@Injectable()
export class OtpService {
  constructor(
    private readonly configService: ConfigService<EnvConfig, true>,
    private readonly prismaService: PrismaService,
    private readonly redisService: RedisService,
  ) {}

  generateSixDigitCode(): string {
    return randomInt(100000, 1000000).toString();
  }

  hashOtpCode(normalizedEmail: string, purpose: OtpPurpose, code: string): string {
    const hmacKey =
      this.configService.get('JWT_ACCESS_SECRET', { infer: true }) ??
      this.configService.get('JWT_REFRESH_SECRET', { infer: true });

    if (!hmacKey) {
      throw new InternalServerErrorException('Authentication secret is not configured');
    }

    return createHmac('sha256', hmacKey)
      .update(`${normalizedEmail}:${purpose}:${code}`)
      .digest('hex');
  }

  async enforceResendLimits(normalizedEmail: string, purpose: OtpPurpose): Promise<void> {
    const cooldownSec = this.configService.get('OTP_RESEND_COOLDOWN_SEC', { infer: true });
    const maxPerHour = this.configService.get('OTP_MAX_RESENDS_PER_HOUR', { infer: true });

    const cooldownKey = `auth:otp:cooldown:${purpose}:${normalizedEmail}`;
    const hourlyKey = `auth:otp:hourly:${purpose}:${normalizedEmail}`;

    const existingCooldownTtl = await this.redisService.getTtlSec(cooldownKey);
    if (existingCooldownTtl > 0) {
      throw new HttpException(
        {
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          error: 'OTP_RESEND_COOLDOWN',
          message: `Please wait ${existingCooldownTtl} seconds before requesting a new code`,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const { count } = await this.redisService.incrementRateLimit(hourlyKey, 3600);
    if (count > maxPerHour) {
      throw new HttpException(
        {
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          error: 'OTP_RESEND_LIMIT_EXCEEDED',
          message: 'Maximum verification code requests exceeded. Please try again later.',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    await this.redisService.setWithTtl(cooldownKey, '1', cooldownSec);
  }

  async createOtpRecord(
    params: {
      userId?: string;
      normalizedEmail: string;
      purpose: OtpPurpose;
    },
    tx?: Prisma.TransactionClient,
  ): Promise<{ plainCode: string; expiresInMinutes: number }> {
    const db = tx ?? this.prismaService;
    const ttlMinutes = this.configService.get('OTP_TTL_MINUTES', { infer: true });
    const now = new Date();
    const expiresAt = new Date(now.getTime() + ttlMinutes * 60 * 1000);
    const plainCode = this.generateSixDigitCode();
    const codeHash = this.hashOtpCode(params.normalizedEmail, params.purpose, plainCode);

    // Invalidate all previous unconsumed OTPs for the same email & purpose
    await db.otpCode.updateMany({
      where: {
        email: params.normalizedEmail,
        purpose: params.purpose,
        consumedAt: null,
      },
      data: {
        consumedAt: now,
      },
    });

    await db.otpCode.create({
      data: {
        userId: params.userId ?? null,
        email: params.normalizedEmail,
        purpose: params.purpose,
        codeHash,
        attempts: 0,
        expiresAt,
      },
    });

    return { plainCode, expiresInMinutes: ttlMinutes };
  }

  /**
   * Validates and atomically consumes a single-use 6-digit OTP for a specific purpose.
   * Prevents replay, purpose confusion, brute-force guessing, and concurrent double-consumption.
   */
  async verifyAndConsumeOtp(
    normalizedEmail: string,
    purpose: OtpPurpose,
    submittedCode: string,
  ): Promise<{ userId: string | null }> {
    const maxAttempts = this.configService.get('OTP_MAX_ATTEMPTS', { infer: true });
    const now = new Date();

    const latestOtp = await this.prismaService.otpCode.findFirst({
      where: {
        email: normalizedEmail,
        purpose,
      },
      orderBy: { createdAt: 'desc' },
    });

    if (
      !latestOtp ||
      latestOtp.consumedAt !== null ||
      latestOtp.expiresAt.getTime() <= now.getTime() ||
      latestOtp.attempts >= maxAttempts
    ) {
      throw new BadRequestException('Invalid or expired verification code');
    }

    const expectedHash = Buffer.from(latestOtp.codeHash, 'hex');
    const candidateHash = Buffer.from(
      this.hashOtpCode(normalizedEmail, purpose, submittedCode),
      'hex',
    );

    const isMatch =
      expectedHash.length === candidateHash.length && timingSafeEqual(expectedHash, candidateHash);

    if (!isMatch) {
      const nextAttempts = latestOtp.attempts + 1;
      await this.prismaService.otpCode.update({
        where: { id: latestOtp.id },
        data: {
          attempts: nextAttempts,
          ...(nextAttempts >= maxAttempts ? { consumedAt: now } : {}),
        },
      });
      throw new BadRequestException('Invalid or expired verification code');
    }

    // Atomic single-use consumption check to block concurrent replay races
    const consumed = await this.prismaService.otpCode.updateMany({
      where: {
        id: latestOtp.id,
        consumedAt: null,
        attempts: { lt: maxAttempts },
        expiresAt: { gt: now },
      },
      data: {
        consumedAt: now,
      },
    });

    if (consumed.count !== 1) {
      throw new BadRequestException('Invalid or expired verification code');
    }

    return { userId: latestOtp.userId };
  }

  /**
   * Issues a short-lived, single-use password reset token stored hashed in Redis.
   */
  async issuePasswordResetToken(
    userId: string,
    normalizedEmail: string,
  ): Promise<{ resetToken: string; expiresInSec: number }> {
    const ttlMinutes = this.configService.get('PASSWORD_RESET_TOKEN_TTL_MINUTES', { infer: true });
    const expiresInSec = ttlMinutes * 60;
    const rawToken = randomBytes(32).toString('base64url');
    const tokenHash = createHash('sha256').update(rawToken).digest('hex');

    await this.redisService.setWithTtl(
      `auth:pwreset:${tokenHash}`,
      JSON.stringify({ userId, email: normalizedEmail } satisfies PasswordResetTokenPayload),
      expiresInSec,
    );

    return { resetToken: rawToken, expiresInSec };
  }

  /**
   * Atomically consumes a single-use password reset token via Redis GETDEL.
   */
  async consumePasswordResetToken(rawToken: string): Promise<PasswordResetTokenPayload> {
    const tokenHash = createHash('sha256').update(rawToken).digest('hex');
    const serialized = await this.redisService.getDel(`auth:pwreset:${tokenHash}`);
    if (!serialized) {
      throw new BadRequestException('Invalid or expired password reset token');
    }
    return JSON.parse(serialized) as PasswordResetTokenPayload;
  }
}
