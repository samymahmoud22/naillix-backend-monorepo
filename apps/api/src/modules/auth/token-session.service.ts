import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Prisma, UserRole, UserStatus } from '@prisma/client';
import type { EnvConfig } from '../../common/config/env.validation';
import {
  REDIS_REVOKED_JTI_PREFIX,
  REDIS_REVOKED_SESSION_PREFIX,
  REDIS_USER_REVOKED_BEFORE_PREFIX,
} from '../../common/guards/jwt-auth.guard';
import type { AccessTokenJwtPayload } from '../../common/interfaces/authenticated-user.interface';
import { PrismaService } from '../../common/prisma/prisma.service';
import { RedisService } from '../../common/redis/redis.service';

export interface IssuedSessionTokens {
  accessToken: string;
  refreshToken: string;
  expiresInSec: number;
  sessionId: string;
}

export interface SessionClientMeta {
  ipAddress?: string;
  userAgent?: string;
}

interface LockedRefreshTokenRow {
  id: string;
  user_id: string;
  family_id: string;
  replaced_by_token_id: string | null;
  expires_at: Date;
  revoked_at: Date | null;
}

type RotationOutcome =
  | {
      kind: 'rotated';
      userId: string;
      userRole: UserRole;
      newSessionId: string;
      rawRefreshToken: string;
    }
  | {
      kind: 'reuse_detected';
      userId: string;
      familyId: string;
      revokedSessionIds: string[];
    }
  | {
      kind: 'invalid_or_expired';
    }
  | {
      kind: 'account_suspended';
    };

@Injectable()
export class TokenSessionService {
  constructor(
    private readonly configService: ConfigService<EnvConfig, true>,
    private readonly jwtService: JwtService,
    private readonly prismaService: PrismaService,
    private readonly redisService: RedisService,
  ) {}

  hashRefreshToken(rawRefreshToken: string): string {
    return createHash('sha256').update(rawRefreshToken).digest('hex');
  }

  async createSessionAndTokens(
    user: { id: string; role: UserRole },
    rememberMe: boolean,
    meta: SessionClientMeta,
    tx?: Prisma.TransactionClient,
  ): Promise<IssuedSessionTokens> {
    const db = tx ?? this.prismaService;
    const ttlDays = rememberMe
      ? this.configService.get('JWT_REFRESH_REMEMBER_ME_TTL_DAYS', { infer: true })
      : this.configService.get('JWT_REFRESH_TTL_DAYS', { infer: true });

    const rawRefreshToken = randomBytes(48).toString('base64url');
    const tokenHash = this.hashRefreshToken(rawRefreshToken);
    const expiresAt = new Date(Date.now() + ttlDays * 24 * 60 * 60 * 1000);
    const familyId = randomUUID();

    const session = await db.refreshToken.create({
      data: {
        userId: user.id,
        familyId,
        tokenHash,
        ipAddress: meta.ipAddress?.slice(0, 45) ?? null,
        userAgent: meta.userAgent ?? null,
        expiresAt,
      },
    });

    const { accessToken, expiresInSec } = await this.mintAccessToken(
      user.id,
      user.role,
      session.id,
    );

    return {
      accessToken,
      refreshToken: rawRefreshToken,
      expiresInSec,
      sessionId: session.id,
    };
  }

  /**
   * Performs transaction-safe Refresh Token Rotation with row-level `FOR UPDATE` locking,
   * concurrent request serialization, and stolen/reused token family invalidation.
   */
  async rotateRefreshToken(
    rawRefreshToken: string,
    meta: SessionClientMeta,
  ): Promise<IssuedSessionTokens> {
    const tokenHash = this.hashRefreshToken(rawRefreshToken);
    const defaultTtlDays = this.configService.get('JWT_REFRESH_TTL_DAYS', { infer: true });

    const outcome = await this.prismaService.executeInTransaction<RotationOutcome>(async (tx) => {
      const rows = await tx.$queryRaw<LockedRefreshTokenRow[]>`
        SELECT "id", "user_id", "family_id", "replaced_by_token_id", "expires_at", "revoked_at"
        FROM "refresh_tokens"
        WHERE "token_hash" = ${tokenHash}
        FOR UPDATE
      `;

      const existing = rows[0];
      if (!existing) {
        return { kind: 'invalid_or_expired' };
      }

      const now = new Date();

      // Reuse Detection: Token was already rotated (or revoked) -> invalidate entire family!
      if (existing.replaced_by_token_id !== null || existing.revoked_at !== null) {
        const activeFamilySessions = await tx.refreshToken.findMany({
          where: {
            familyId: existing.family_id,
            revokedAt: null,
          },
          select: { id: true },
        });

        await tx.refreshToken.updateMany({
          where: {
            familyId: existing.family_id,
            revokedAt: null,
          },
          data: {
            revokedAt: now,
          },
        });

        await tx.auditLog.create({
          data: {
            actorId: existing.user_id,
            action: 'auth.refresh_token_reuse_detected',
            targetType: 'refresh_token_family',
            targetId: existing.family_id,
            ipAddress: meta.ipAddress?.slice(0, 45) ?? null,
            metadata: {
              reusedSessionId: existing.id,
              invalidatedSessionsCount: activeFamilySessions.length,
            },
          },
        });

        return {
          kind: 'reuse_detected',
          userId: existing.user_id,
          familyId: existing.family_id,
          revokedSessionIds: activeFamilySessions.map((s) => s.id),
        };
      }

      if (existing.expires_at.getTime() <= now.getTime()) {
        await tx.refreshToken.update({
          where: { id: existing.id },
          data: { revokedAt: now },
        });
        return { kind: 'invalid_or_expired' };
      }

      const user = await tx.user.findUnique({
        where: { id: existing.user_id },
      });

      if (!user || user.status === UserStatus.deleted || user.deletedAt !== null) {
        await tx.refreshToken.update({
          where: { id: existing.id },
          data: { revokedAt: now },
        });
        return { kind: 'invalid_or_expired' };
      }

      if (user.status === UserStatus.suspended) {
        await tx.refreshToken.updateMany({
          where: { userId: user.id, revokedAt: null },
          data: { revokedAt: now },
        });
        return { kind: 'account_suspended' };
      }

      if (!user.emailVerifiedAt) {
        return { kind: 'invalid_or_expired' };
      }

      // Preserve remaining lifetime or extend by standard refresh TTL without exceeding original policy
      const remainingMs = existing.expires_at.getTime() - now.getTime();
      const standardMs = defaultTtlDays * 24 * 60 * 60 * 1000;
      const nextExpiresAt = new Date(now.getTime() + Math.max(remainingMs, standardMs));

      const nextRawToken = randomBytes(48).toString('base64url');
      const nextHash = this.hashRefreshToken(nextRawToken);

      const replacement = await tx.refreshToken.create({
        data: {
          userId: user.id,
          familyId: existing.family_id,
          tokenHash: nextHash,
          ipAddress: meta.ipAddress?.slice(0, 45) ?? null,
          userAgent: meta.userAgent ?? null,
          expiresAt: nextExpiresAt,
        },
      });

      await tx.refreshToken.update({
        where: { id: existing.id },
        data: {
          revokedAt: now,
          replacedByTokenId: replacement.id,
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: user.id,
          actorRole: user.role,
          action: 'auth.token_refreshed',
          targetType: 'refresh_token',
          targetId: replacement.id,
          ipAddress: meta.ipAddress?.slice(0, 45) ?? null,
          metadata: { previousSessionId: existing.id, familyId: existing.family_id },
        },
      });

      return {
        kind: 'rotated',
        userId: user.id,
        userRole: user.role,
        newSessionId: replacement.id,
        rawRefreshToken: nextRawToken,
      };
    });

    if (outcome.kind === 'reuse_detected') {
      const accessTtlSec = this.configService.get('JWT_ACCESS_TTL_SEC', { infer: true });
      await Promise.all(
        outcome.revokedSessionIds.map((sid) =>
          this.redisService.setWithTtl(`${REDIS_REVOKED_SESSION_PREFIX}${sid}`, '1', accessTtlSec),
        ),
      );
      throw new UnauthorizedException('Invalid or expired refresh token');
    }

    if (outcome.kind === 'account_suspended') {
      throw new ForbiddenException('Account is suspended');
    }

    if (outcome.kind === 'invalid_or_expired') {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }

    // Revoke previous access tokens tied to the rotated parent session ID? Note: new access token uses newSessionId.
    const { accessToken, expiresInSec } = await this.mintAccessToken(
      outcome.userId,
      outcome.userRole,
      outcome.newSessionId,
    );

    return {
      accessToken,
      refreshToken: outcome.rawRefreshToken,
      expiresInSec,
      sessionId: outcome.newSessionId,
    };
  }

  async revokeCurrentSession(params: {
    userId: string;
    sessionId: string;
    jti: string;
    tokenExpiresAtSec: number;
    rawRefreshToken?: string;
  }): Promise<void> {
    const now = new Date();
    const accessTtlSec = Math.max(
      60,
      params.tokenExpiresAtSec - Math.floor(Date.now() / 1000) + 30,
    );

    await this.prismaService.refreshToken.updateMany({
      where: {
        userId: params.userId,
        OR: [
          { id: params.sessionId },
          ...(params.rawRefreshToken
            ? [{ tokenHash: this.hashRefreshToken(params.rawRefreshToken) }]
            : []),
        ],
        revokedAt: null,
      },
      data: { revokedAt: now },
    });

    await Promise.all([
      this.redisService.setWithTtl(`${REDIS_REVOKED_JTI_PREFIX}${params.jti}`, '1', accessTtlSec),
      this.redisService.setWithTtl(
        `${REDIS_REVOKED_SESSION_PREFIX}${params.sessionId}`,
        '1',
        accessTtlSec,
      ),
    ]);
  }

  async revokeAllUserSessions(
    userId: string,
    currentToken?: { jti: string; tokenExpiresAtSec: number },
    tx?: Prisma.TransactionClient,
  ): Promise<void> {
    const db = tx ?? this.prismaService;
    const nowMs = Date.now();
    const accessTtlSec = this.configService.get('JWT_ACCESS_TTL_SEC', { infer: true }) + 60;

    await db.refreshToken.updateMany({
      where: {
        userId,
        revokedAt: null,
      },
      data: {
        revokedAt: new Date(nowMs),
      },
    });

    await this.redisService.setWithTtl(
      `${REDIS_USER_REVOKED_BEFORE_PREFIX}${userId}`,
      String(nowMs),
      accessTtlSec,
    );

    if (currentToken) {
      await this.redisService.setWithTtl(
        `${REDIS_REVOKED_JTI_PREFIX}${currentToken.jti}`,
        '1',
        accessTtlSec,
      );
    }
  }

  async listActiveSessions(
    userId: string,
    currentSessionId: string,
  ): Promise<
    Array<{
      id: string;
      ipAddress: string | null;
      userAgent: string | null;
      createdAt: Date;
      expiresAt: Date;
      isCurrent: boolean;
    }>
  > {
    const sessions = await this.prismaService.refreshToken.findMany({
      where: {
        userId,
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        ipAddress: true,
        userAgent: true,
        createdAt: true,
        expiresAt: true,
      },
    });

    return sessions.map((s) => ({
      ...s,
      isCurrent: s.id === currentSessionId,
    }));
  }

  async revokeSpecificSession(userId: string, targetSessionId: string): Promise<void> {
    const session = await this.prismaService.refreshToken.findFirst({
      where: {
        id: targetSessionId,
        userId,
      },
    });

    if (!session) {
      throw new NotFoundException('Session not found');
    }

    if (!session.revokedAt) {
      await this.prismaService.refreshToken.update({
        where: { id: session.id },
        data: { revokedAt: new Date() },
      });
    }

    const accessTtlSec = this.configService.get('JWT_ACCESS_TTL_SEC', { infer: true }) + 60;
    await this.redisService.setWithTtl(
      `${REDIS_REVOKED_SESSION_PREFIX}${session.id}`,
      '1',
      accessTtlSec,
    );
  }

  private async mintAccessToken(
    userId: string,
    role: UserRole,
    sessionId: string,
  ): Promise<{ accessToken: string; expiresInSec: number }> {
    const secret = this.configService.get('JWT_ACCESS_SECRET', { infer: true });
    if (!secret) {
      throw new InternalServerErrorException('JWT_ACCESS_SECRET is not configured');
    }

    const expiresInSec = this.configService.get('JWT_ACCESS_TTL_SEC', { infer: true });
    const issuer = this.configService.get('JWT_ISSUER', { infer: true });
    const audience = this.configService.get('JWT_AUDIENCE', { infer: true });

    const payload: AccessTokenJwtPayload = {
      sub: userId,
      role,
      sid: sessionId,
      jti: randomUUID(),
    };

    const accessToken = await this.jwtService.signAsync(payload, {
      secret,
      algorithm: 'HS256',
      expiresIn: expiresInSec,
      issuer,
      audience,
    });

    return { accessToken, expiresInSec };
  }
}
