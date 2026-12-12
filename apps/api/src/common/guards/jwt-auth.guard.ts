import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { UserStatus } from '@prisma/client';
import type { Request } from 'express';
import type { EnvConfig } from '../config/env.validation';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import type {
  AccessTokenJwtPayload,
  AuthenticatedUser,
} from '../interfaces/authenticated-user.interface';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';

export const REDIS_REVOKED_JTI_PREFIX = 'auth:revoked:jti:';
export const REDIS_REVOKED_SESSION_PREFIX = 'auth:revoked:sid:';
export const REDIS_USER_REVOKED_BEFORE_PREFIX = 'auth:revoked:user_before:';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService<EnvConfig, true>,
    private readonly prismaService: PrismaService,
    private readonly redisService: RedisService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (isPublic) {
      return true;
    }

    const request = context.switchToHttp().getRequest<Request & { user?: AuthenticatedUser }>();

    const token = this.extractBearerToken(request);
    if (!token) {
      throw new UnauthorizedException('Authentication required');
    }

    request.user = await this.authenticate(token);
    return true;
  }

  async authenticate(token: string): Promise<AuthenticatedUser> {
    const secret = this.configService.get('JWT_ACCESS_SECRET', { infer: true });
    if (!secret) {
      throw new UnauthorizedException('Authentication service is not configured');
    }

    let payload: AccessTokenJwtPayload;
    try {
      payload = await this.jwtService.verifyAsync<AccessTokenJwtPayload>(token, {
        secret,
        algorithms: ['HS256'],
        issuer: this.configService.get('JWT_ISSUER', { infer: true }),
        audience: this.configService.get('JWT_AUDIENCE', { infer: true }),
      });
    } catch {
      throw new UnauthorizedException('Invalid or expired authentication token');
    }

    if (
      !payload.sub ||
      !payload.sid ||
      !payload.jti ||
      typeof payload.exp !== 'number' ||
      typeof payload.iat !== 'number'
    ) {
      throw new UnauthorizedException('Malformed authentication token');
    }

    // Check fast Redis revocation markers (jti, session id, user-wide revocation timestamp)
    const [jtiRevoked, sidRevoked, userRevokedBefore] = await Promise.all([
      this.redisService.get(`${REDIS_REVOKED_JTI_PREFIX}${payload.jti}`),
      this.redisService.get(`${REDIS_REVOKED_SESSION_PREFIX}${payload.sid}`),
      this.redisService.get(`${REDIS_USER_REVOKED_BEFORE_PREFIX}${payload.sub}`),
    ]);

    if (jtiRevoked || sidRevoked) {
      throw new UnauthorizedException('Session has expired or been revoked');
    }

    const [user, session] = await Promise.all([
      this.prismaService.user.findUnique({
        where: { id: payload.sub },
        include: {
          doctorProfile: {
            select: { verificationStatus: true },
          },
        },
      }),
      this.prismaService.refreshToken.findUnique({
        where: { id: payload.sid },
      }),
    ]);

    if (!user || user.status === UserStatus.deleted || user.deletedAt !== null) {
      throw new UnauthorizedException('Invalid authentication credentials');
    }

    if (user.status === UserStatus.suspended) {
      throw new ForbiddenException('Account is suspended');
    }

    if (!user.emailVerifiedAt) {
      throw new ForbiddenException('Email verification is required');
    }

    if (
      !session ||
      session.userId !== user.id ||
      session.revokedAt !== null ||
      session.expiresAt.getTime() <= Date.now() ||
      (userRevokedBefore !== null && session.createdAt.getTime() < Number(userRevokedBefore))
    ) {
      throw new UnauthorizedException('Session has expired or been revoked');
    }

    return {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      role: user.role,
      status: user.status,
      locale: user.locale,
      timezone: user.timezone,
      emailVerifiedAt: user.emailVerifiedAt,
      sessionId: session.id,
      jti: payload.jti,
      tokenIssuedAtSec: payload.iat,
      tokenExpiresAtSec: payload.exp,
      doctorVerificationStatus: user.doctorProfile?.verificationStatus,
    };
  }

  private extractBearerToken(request: Request): string | undefined {
    const authHeader = request.headers.authorization;
    if (!authHeader || typeof authHeader !== 'string') {
      return undefined;
    }
    const [scheme, value, ...extra] = authHeader.trim().split(/\s+/);
    if (extra.length > 0 || scheme?.toLowerCase() !== 'bearer' || !value) {
      return undefined;
    }
    return value;
  }
}
