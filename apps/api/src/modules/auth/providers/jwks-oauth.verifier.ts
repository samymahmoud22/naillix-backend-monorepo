import { createHash, createPublicKey, JsonWebKey, verify } from 'node:crypto';
import { ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { OAuthProvider } from '@prisma/client';
import type { IOAuthProviderVerifier, VerifiedOAuthIdentity } from './oauth-verifier.interface';

export interface JwksKeyEntry extends JsonWebKey {
  kid?: string;
  alg?: string;
  use?: string;
}

export interface JwksResponse {
  keys: JwksKeyEntry[];
}

export interface JwksOAuthVerifierConfig {
  provider: OAuthProvider;
  allowedIssuers: string[];
  expectedAudience: string | undefined;
  jwksUrl: string;
  fetchJwks?: () => Promise<JwksResponse>;
}

interface RawOidcPayload {
  iss?: unknown;
  aud?: unknown;
  sub?: unknown;
  exp?: unknown;
  nbf?: unknown;
  iat?: unknown;
  email?: unknown;
  email_verified?: unknown;
  name?: unknown;
  nonce?: unknown;
}

/**
 * Cryptographic OIDC ID-token verifier backed by provider JWKS (RS256).
 * Validates JWT header, RSA-SHA256 signature, issuer, audience, expiration,
 * subject identifier, verified email claim, and optional OIDC nonce.
 *
 * When provider client/service credentials are not configured in the environment,
 * `isConfigured()` is false and `verifyIdToken()` returns 503 PENDING_CONFIGURATION.
 */
export class JwksOAuthVerifier implements IOAuthProviderVerifier {
  private cachedKeys: { keys: JwksKeyEntry[]; expiresAtMs: number } | null = null;

  constructor(private readonly config: JwksOAuthVerifierConfig) {}

  isConfigured(): boolean {
    return Boolean(this.config.expectedAudience && this.config.expectedAudience.trim().length > 0);
  }

  async verifyIdToken(idToken: string, expectedNonce?: string): Promise<VerifiedOAuthIdentity> {
    if (!this.isConfigured() || !this.config.expectedAudience) {
      throw new ServiceUnavailableException({
        statusCode: 503,
        error: 'OAUTH_PROVIDER_PENDING_CONFIGURATION',
        message: `${this.config.provider} OAuth provider is pending credential configuration`,
      });
    }

    const segments = idToken.split('.');
    if (segments.length !== 3 || !segments[0] || !segments[1] || !segments[2]) {
      throw new UnauthorizedException('Malformed OAuth identity token');
    }

    const [headerB64, payloadB64, signatureB64] = segments;
    let header: { alg?: unknown; kid?: unknown };
    let payload: RawOidcPayload;

    try {
      header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8')) as {
        alg?: unknown;
        kid?: unknown;
      };
      payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as RawOidcPayload;
    } catch {
      throw new UnauthorizedException('Malformed OAuth identity token');
    }

    if (header.alg !== 'RS256' || typeof header.kid !== 'string' || header.kid.length === 0) {
      throw new UnauthorizedException('Unsupported OAuth identity token algorithm or key header');
    }

    const jwk = await this.resolveSigningJwk(header.kid);
    const publicKey = createPublicKey({ key: jwk, format: 'jwk' });
    const signingInput = Buffer.from(`${headerB64}.${payloadB64}`, 'utf8');
    const signature = Buffer.from(signatureB64, 'base64url');

    const signatureValid = verify('RSA-SHA256', signingInput, publicKey, signature);
    if (!signatureValid) {
      throw new UnauthorizedException('Invalid OAuth identity token signature');
    }

    // 1. Validate Issuer
    if (typeof payload.iss !== 'string' || !this.config.allowedIssuers.includes(payload.iss)) {
      throw new UnauthorizedException('Invalid OAuth identity token issuer');
    }

    // 2. Validate Audience
    const audMatches = Array.isArray(payload.aud)
      ? payload.aud.includes(this.config.expectedAudience)
      : payload.aud === this.config.expectedAudience;
    if (!audMatches) {
      throw new UnauthorizedException('Invalid OAuth identity token audience');
    }

    // 3. Validate Expiration & Not-Before (30s clock-skew allowance)
    const nowSec = Math.floor(Date.now() / 1000);
    if (typeof payload.exp !== 'number' || payload.exp + 30 <= nowSec) {
      throw new UnauthorizedException('OAuth identity token has expired');
    }
    if (typeof payload.nbf === 'number' && payload.nbf - 30 > nowSec) {
      throw new UnauthorizedException('OAuth identity token is not yet valid');
    }

    // 4. Validate Provider Subject Identifier
    if (typeof payload.sub !== 'string' || payload.sub.trim().length === 0) {
      throw new UnauthorizedException('OAuth identity token is missing subject identifier');
    }

    // 5. Validate Nonce when expected
    if (expectedNonce !== undefined) {
      if (typeof payload.nonce !== 'string' || payload.nonce.length === 0) {
        throw new UnauthorizedException('OAuth identity token is missing required nonce');
      }
      const sha256Hex = createHash('sha256').update(expectedNonce).digest('hex');
      const sha256B64 = createHash('sha256').update(expectedNonce).digest('base64url');
      if (
        payload.nonce !== expectedNonce &&
        payload.nonce !== sha256Hex &&
        payload.nonce !== sha256B64
      ) {
        throw new UnauthorizedException('OAuth identity token nonce mismatch');
      }
    }

    if (typeof payload.email !== 'string' || payload.email.trim().length === 0) {
      throw new UnauthorizedException('OAuth identity token did not provide an email address');
    }

    const emailVerified = payload.email_verified === true || payload.email_verified === 'true';

    return {
      provider: this.config.provider,
      subject: payload.sub.trim(),
      email: payload.email.trim().toLowerCase(),
      emailVerified,
      fullName:
        typeof payload.name === 'string' && payload.name.trim().length > 0
          ? payload.name.trim()
          : undefined,
    };
  }

  private async resolveSigningJwk(kid: string): Promise<JwksKeyEntry> {
    const nowMs = Date.now();
    if (!this.cachedKeys || this.cachedKeys.expiresAtMs <= nowMs) {
      await this.refreshJwksCache();
    }

    let match = this.cachedKeys?.keys.find((k) => k.kid === kid);
    if (!match) {
      await this.refreshJwksCache();
      match = this.cachedKeys?.keys.find((k) => k.kid === kid);
    }

    if (!match) {
      throw new UnauthorizedException('Unknown OAuth signing key identifier');
    }

    return match;
  }

  private async refreshJwksCache(): Promise<void> {
    let jwks: JwksResponse;
    if (this.config.fetchJwks) {
      jwks = await this.config.fetchJwks();
    } else {
      const res = await fetch(this.config.jwksUrl);
      if (!res.ok) {
        throw new ServiceUnavailableException('Unable to retrieve OAuth provider JWKS');
      }
      jwks = (await res.json()) as JwksResponse;
    }

    if (!jwks || !Array.isArray(jwks.keys)) {
      throw new ServiceUnavailableException('Malformed OAuth provider JWKS response');
    }

    this.cachedKeys = {
      keys: jwks.keys,
      expiresAtMs: Date.now() + 15 * 60 * 1000,
    };
  }
}
