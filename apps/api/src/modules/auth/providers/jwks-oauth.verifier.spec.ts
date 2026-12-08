import { createHash, generateKeyPairSync, KeyObject, sign } from 'node:crypto';
import { ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { OAuthProvider } from '@prisma/client';
import { JwksKeyEntry, JwksOAuthVerifier } from './jwks-oauth.verifier';

describe('JwksOAuthVerifier (Google & Apple RS256 OIDC unit tests)', () => {
  let privateKey: KeyObject;
  let publicJwk: JwksKeyEntry;
  const kid = 'test-rsa-key-01';
  const googleClientId = 'synthetic-google-client.apps.googleusercontent.com';
  const appleServiceId = 'com.naillix.test.service';

  beforeAll(() => {
    const pair = generateKeyPairSync('rsa', { modulusLength: 2048 });
    privateKey = pair.privateKey;
    publicJwk = {
      ...(pair.publicKey.export({ format: 'jwk' }) as JwksKeyEntry),
      kid,
      alg: 'RS256',
      use: 'sig',
    };
  });

  const signTestOidcToken = (
    claims: Record<string, unknown>,
    headerOverride?: Record<string, unknown>,
  ): string => {
    const header = Buffer.from(
      JSON.stringify({ alg: 'RS256', typ: 'JWT', kid, ...headerOverride }),
    ).toString('base64url');
    const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
    const signingInput = Buffer.from(`${header}.${payload}`, 'utf8');
    const signature = sign('RSA-SHA256', signingInput, privateKey).toString('base64url');
    return `${header}.${payload}.${signature}`;
  };

  it('returns 503 PENDING_CONFIGURATION when provider client ID is unconfigured', async () => {
    const unconfigured = new JwksOAuthVerifier({
      provider: OAuthProvider.apple,
      allowedIssuers: ['https://appleid.apple.com'],
      expectedAudience: undefined,
      jwksUrl: 'https://appleid.apple.com/auth/keys',
    });

    expect(unconfigured.isConfigured()).toBe(false);
    await expect(unconfigured.verifyIdToken('a.b.c')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('verifies valid Google RS256 ID token signature, issuer, audience, and subject', async () => {
    const verifier = new JwksOAuthVerifier({
      provider: OAuthProvider.google,
      allowedIssuers: ['https://accounts.google.com', 'accounts.google.com'],
      expectedAudience: googleClientId,
      jwksUrl: 'https://www.googleapis.com/oauth2/v3/certs',
      fetchJwks: () => Promise.resolve({ keys: [publicJwk] }),
    });

    const nowSec = Math.floor(Date.now() / 1000);
    const idToken = signTestOidcToken({
      iss: 'https://accounts.google.com',
      aud: googleClientId,
      sub: 'google-sub-12345',
      email: 'OAuth.Patient@naillix.test',
      email_verified: true,
      name: 'Synthetic Google User',
      iat: nowSec,
      exp: nowSec + 600,
    });

    const identity = await verifier.verifyIdToken(idToken);
    expect(identity).toEqual({
      provider: OAuthProvider.google,
      subject: 'google-sub-12345',
      email: 'oauth.patient@naillix.test',
      emailVerified: true,
      fullName: 'Synthetic Google User',
    });
  });

  it('verifies Apple RS256 token with SHA-256 hashed OIDC nonce and rejects nonce mismatch', async () => {
    const verifier = new JwksOAuthVerifier({
      provider: OAuthProvider.apple,
      allowedIssuers: ['https://appleid.apple.com'],
      expectedAudience: appleServiceId,
      jwksUrl: 'https://appleid.apple.com/auth/keys',
      fetchJwks: () => Promise.resolve({ keys: [publicJwk] }),
    });

    const rawNonce = 'raw-client-nonce-xyz-987';
    const hashedNonce = createHash('sha256').update(rawNonce).digest('hex');
    const nowSec = Math.floor(Date.now() / 1000);

    const idToken = signTestOidcToken({
      iss: 'https://appleid.apple.com',
      aud: appleServiceId,
      sub: 'apple-sub-999',
      email: 'apple.doctor@naillix.test',
      email_verified: 'true',
      nonce: hashedNonce,
      iat: nowSec,
      exp: nowSec + 600,
    });

    const valid = await verifier.verifyIdToken(idToken, rawNonce);
    expect(valid.subject).toBe('apple-sub-999');
    expect(valid.emailVerified).toBe(true);

    await expect(verifier.verifyIdToken(idToken, 'wrong-nonce')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('rejects wrong issuer, wrong audience, expired tokens, missing sub, and tampered signatures', async () => {
    const verifier = new JwksOAuthVerifier({
      provider: OAuthProvider.google,
      allowedIssuers: ['https://accounts.google.com'],
      expectedAudience: googleClientId,
      jwksUrl: 'https://www.googleapis.com/oauth2/v3/certs',
      fetchJwks: () => Promise.resolve({ keys: [publicJwk] }),
    });

    const nowSec = Math.floor(Date.now() / 1000);

    // Wrong issuer
    const badIss = signTestOidcToken({
      iss: 'https://evil.issuer.test',
      aud: googleClientId,
      sub: 'sub-1',
      email: 'a@naillix.test',
      exp: nowSec + 600,
    });
    await expect(verifier.verifyIdToken(badIss)).rejects.toBeInstanceOf(UnauthorizedException);

    // Wrong audience
    const badAud = signTestOidcToken({
      iss: 'https://accounts.google.com',
      aud: 'other-client-id',
      sub: 'sub-1',
      email: 'a@naillix.test',
      exp: nowSec + 600,
    });
    await expect(verifier.verifyIdToken(badAud)).rejects.toBeInstanceOf(UnauthorizedException);

    // Expired
    const expired = signTestOidcToken({
      iss: 'https://accounts.google.com',
      aud: googleClientId,
      sub: 'sub-1',
      email: 'a@naillix.test',
      exp: nowSec - 120,
    });
    await expect(verifier.verifyIdToken(expired)).rejects.toBeInstanceOf(UnauthorizedException);

    // Missing sub
    const noSub = signTestOidcToken({
      iss: 'https://accounts.google.com',
      aud: googleClientId,
      email: 'a@naillix.test',
      exp: nowSec + 600,
    });
    await expect(verifier.verifyIdToken(noSub)).rejects.toBeInstanceOf(UnauthorizedException);

    // Tampered payload
    const validToken = signTestOidcToken({
      iss: 'https://accounts.google.com',
      aud: googleClientId,
      sub: 'sub-1',
      email: 'a@naillix.test',
      exp: nowSec + 600,
    });
    const parts = validToken.split('.');
    const tamperedPayload = Buffer.from(
      JSON.stringify({
        iss: 'https://accounts.google.com',
        aud: googleClientId,
        sub: 'admin-impersonation',
        email: 'admin@naillix.test',
        exp: nowSec + 600,
      }),
    ).toString('base64url');
    const tamperedToken = `${parts[0]}.${tamperedPayload}.${parts[2]}`;

    await expect(verifier.verifyIdToken(tamperedToken)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });
});
