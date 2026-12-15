import { validateEnv } from './env.validation';

describe('validateEnv', () => {
  it('applies safe development defaults when non-secret env vars are omitted', () => {
    const config = validateEnv({});
    expect(config.NODE_ENV).toBe('development');
    expect(config.PORT).toBe(3000);
    expect(config.APP_TIMEZONE).toBe('Africa/Cairo');
    expect(config.SWAGGER_ENABLED).toBe(true);
    expect(config.JWT_ACCESS_SECRET).toBeUndefined();
  });

  it('rejects out-of-range PORT values', () => {
    expect(() => validateEnv({ PORT: '70000' })).toThrow(/PORT/);
  });

  it('rejects weak JWT secrets shorter than 32 characters', () => {
    expect(() =>
      validateEnv({
        JWT_ACCESS_SECRET: 'too_short_secret',
      }),
    ).toThrow(/JWT_ACCESS_SECRET/);
  });

  it('requires all critical infrastructure and security variables in production', () => {
    expect(() =>
      validateEnv({
        NODE_ENV: 'production',
      }),
    ).toThrow(/DATABASE_URL is required when NODE_ENV=production/);
  });

  it('accepts valid production config and disables Swagger by default', () => {
    const synthetic32CharKey = 'synthetic_test_only_key_with_32_characters!!';
    const config = validateEnv({
      NODE_ENV: 'production',
      PORT: '4000',
      DATABASE_URL: 'postgresql://user:pass@db.internal:5432/naillix',
      REDIS_URL: 'redis://redis.internal:6379',
      JWT_ACCESS_SECRET: synthetic32CharKey,
      JWT_REFRESH_SECRET: synthetic32CharKey,
      DATA_ENCRYPTION_KEY: synthetic32CharKey,
      S3_ENDPOINT: 'https://s3.eu-central-1.amazonaws.com',
      S3_BUCKET: 'naillix-private-prod',
      S3_ACCESS_KEY_ID: 'synthetic_s3_key_id',
      S3_SECRET_ACCESS_KEY: 'synthetic_s3_secret_key',
      AI_SERVICE_URL: 'http://ai-service.internal:8000',
      AI_SERVICE_API_KEY: 'synthetic_internal_ai_api_key',
      PAYMOB_HMAC_SECRET: 'synthetic_paymob_hmac_secret',
      ADMIN_MFA_REQUIRED: 'true',
    });

    expect(config.NODE_ENV).toBe('production');
    expect(config.PORT).toBe(4000);
    expect(config.SWAGGER_ENABLED).toBe(false);
  });
});
