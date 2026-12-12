import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';
import type { EnvConfig } from '../config/env.validation';
import { AUTH_RATE_LIMIT_KEY, AuthRateLimitOptions } from '../decorators/auth-rate-limit.decorator';
import { RedisService } from '../redis/redis.service';

@Injectable()
export class AuthRateLimitGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly configService: ConfigService<EnvConfig, true>,
    private readonly redisService: RedisService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const options = this.reflector.getAllAndOverride<AuthRateLimitOptions | undefined>(
      AUTH_RATE_LIMIT_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (!options) {
      return true;
    }

    const request = context.switchToHttp().getRequest<Request>();
    const response = context.switchToHttp().getResponse<Response>();

    const defaultLimit = this.configService.get('AUTH_RATE_LIMIT_MAX_REQUESTS', { infer: true });
    const defaultWindowSec = this.configService.get('AUTH_RATE_LIMIT_WINDOW_SEC', { infer: true });

    const limit = options.limit ?? defaultLimit;
    const windowSec = options.windowSec ?? defaultWindowSec;
    const clientIp = options.keyPrefix.startsWith('pay-')
      ? request.ip || request.socket.remoteAddress || 'unknown'
      : this.extractClientIp(request);
    const rateKey = `auth:ratelimit:${options.keyPrefix}:${clientIp}`;

    const { count, ttlSec } = await this.redisService.incrementRateLimit(rateKey, windowSec);

    response.setHeader('X-RateLimit-Limit', String(limit));
    response.setHeader('X-RateLimit-Remaining', String(Math.max(0, limit - count)));

    if (count > limit) {
      response.setHeader('Retry-After', String(ttlSec));
      throw new HttpException(
        {
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          error: 'TOO_MANY_REQUESTS',
          message: 'Too many authentication requests. Please try again shortly.',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    return true;
  }

  private extractClientIp(request: Request): string {
    const forwarded = request.headers['x-forwarded-for'];
    if (typeof forwarded === 'string' && forwarded.trim().length > 0) {
      return forwarded.split(',')[0].trim();
    }
    return request.ip || request.socket.remoteAddress || 'unknown';
  }
}
