import type { OAuthProvider } from '@prisma/client';

export const GOOGLE_OAUTH_VERIFIER = Symbol('GOOGLE_OAUTH_VERIFIER');
export const APPLE_OAUTH_VERIFIER = Symbol('APPLE_OAUTH_VERIFIER');

export interface VerifiedOAuthIdentity {
  provider: OAuthProvider;
  subject: string;
  email: string;
  emailVerified: boolean;
  fullName?: string;
}

export interface IOAuthProviderVerifier {
  isConfigured(): boolean;
  verifyIdToken(idToken: string, expectedNonce?: string): Promise<VerifiedOAuthIdentity>;
}
