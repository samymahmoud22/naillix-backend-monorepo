import { CustomDecorator, SetMetadata } from '@nestjs/common';

export const AUTH_RATE_LIMIT_KEY = 'authRateLimit';

export interface AuthRateLimitOptions {
  keyPrefix: string;
  limit?: number;
  windowSec?: number;
}

export const AuthRateLimit = (options: AuthRateLimitOptions): CustomDecorator<string> =>
  SetMetadata(AUTH_RATE_LIMIT_KEY, options);
