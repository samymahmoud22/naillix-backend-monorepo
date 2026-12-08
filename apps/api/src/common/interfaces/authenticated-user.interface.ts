import type { DoctorVerificationStatus, LocaleCode, UserRole, UserStatus } from '@prisma/client';

/**
 * Minimal JWT access token claims.
 * SECURITY INVARIANT: Never embed medical records, emails, phone numbers, or names inside JWTs.
 */
export interface AccessTokenJwtPayload {
  sub: string;
  role: UserRole;
  sid: string;
  jti: string;
  iat?: number;
  exp?: number;
  iss?: string;
  aud?: string | string[];
}

export interface AuthenticatedUser {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
  status: UserStatus;
  locale: LocaleCode;
  timezone: string;
  emailVerifiedAt: Date;
  sessionId: string;
  jti: string;
  tokenIssuedAtSec: number;
  tokenExpiresAtSec: number;
  doctorVerificationStatus?: DoctorVerificationStatus;
}
