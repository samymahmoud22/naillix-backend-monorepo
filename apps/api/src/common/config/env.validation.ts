import { z } from 'zod';

const booleanFromEnv = z
  .union([z.boolean(), z.enum(['true', 'false', '1', '0'])])
  .transform((val) => val === true || val === 'true' || val === '1');

const optionalNonEmptyString = z
  .string()
  .optional()
  .transform((v) => (v && v.trim().length > 0 ? v.trim() : undefined));

const secretMin32Optional = z
  .string()
  .optional()
  .transform((v) => (v && v.trim().length > 0 ? v.trim() : undefined))
  .refine((v) => v === undefined || v.length >= 32, {
    message: 'Secret must be at least 32 characters long when provided',
  });

export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    API_CORS_ORIGINS: z.string().min(1).default('http://localhost:3001'),
    APP_TIMEZONE: z.string().min(1).default('Africa/Cairo'),
    SWAGGER_ENABLED: booleanFromEnv.optional(),

    // Database & Redis
    DATABASE_URL: optionalNonEmptyString,
    REDIS_URL: optionalNonEmptyString,

    // Auth, OAuth & Encryption (never hardcode fallback secrets)
    JWT_ACCESS_SECRET: secretMin32Optional,
    JWT_ACCESS_TTL: z.string().min(2).default('15m'),
    JWT_REFRESH_SECRET: secretMin32Optional,
    JWT_REFRESH_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(7),
    DATA_ENCRYPTION_KEY: secretMin32Optional,
    GOOGLE_CLIENT_ID: optionalNonEmptyString,
    APPLE_SERVICE_ID: optionalNonEmptyString,
    APPLE_TEAM_ID: optionalNonEmptyString,

    // Private S3-Compatible Storage
    S3_ENDPOINT: z
      .string()
      .url()
      .optional()
      .or(z.literal(''))
      .transform((v) => v || undefined),
    S3_REGION: z.string().min(1).default('us-east-1'),
    S3_BUCKET: optionalNonEmptyString,
    S3_ACCESS_KEY_ID: optionalNonEmptyString,
    S3_SECRET_ACCESS_KEY: optionalNonEmptyString,
    S3_PRESIGNED_TTL_SEC: z.coerce.number().int().min(60).max(3600).default(300),

    // AI Inference Service
    AI_SERVICE_URL: z.string().url().default('http://localhost:8000'),
    AI_SERVICE_API_KEY: optionalNonEmptyString,
    AI_SERVICE_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120000).default(15000),
    SCAN_MAX_PHOTOS_MOBILE: z.coerce.number().int().min(1).max(10).default(3),
    SCAN_MAX_PHOTOS_WEB: z.coerce.number().int().min(1).max(20).default(10),

    // Paymob
    PAYMOB_API_KEY: optionalNonEmptyString,
    PAYMOB_SECRET_KEY: optionalNonEmptyString,
    PAYMOB_PUBLIC_KEY: optionalNonEmptyString,
    PAYMOB_HMAC_SECRET: optionalNonEmptyString,
    PAYMOB_INTEGRATION_CARD_ID: optionalNonEmptyString,
    PAYMOB_INTEGRATION_WALLET_ID: optionalNonEmptyString,
    PAYMOB_INTEGRATION_KIOSK_ID: optionalNonEmptyString,

    // Notifications, Email & Telehealth Video
    EMAIL_PROVIDER_API_KEY: optionalNonEmptyString,
    EMAIL_FROM_ADDRESS: z.string().email().default('noreply@naillix.local'),
    FIREBASE_PROJECT_ID: optionalNonEmptyString,
    FIREBASE_CLIENT_EMAIL: optionalNonEmptyString,
    FIREBASE_PRIVATE_KEY: optionalNonEmptyString,
    VIDEO_PROVIDER: z.enum(['livekit', 'agora']).default('livekit'),
    LIVEKIT_WS_URL: optionalNonEmptyString,
    LIVEKIT_API_KEY: optionalNonEmptyString,
    LIVEKIT_API_SECRET: optionalNonEmptyString,
  })
  .transform((cfg) => ({
    ...cfg,
    SWAGGER_ENABLED: cfg.SWAGGER_ENABLED ?? cfg.NODE_ENV !== 'production',
  }))
  .superRefine((cfg, ctx) => {
    if (cfg.NODE_ENV === 'production') {
      const requiredInProd: Array<keyof typeof cfg> = [
        'DATABASE_URL',
        'REDIS_URL',
        'JWT_ACCESS_SECRET',
        'JWT_REFRESH_SECRET',
        'DATA_ENCRYPTION_KEY',
        'S3_ENDPOINT',
        'S3_BUCKET',
        'S3_ACCESS_KEY_ID',
        'S3_SECRET_ACCESS_KEY',
        'AI_SERVICE_API_KEY',
        'PAYMOB_HMAC_SECRET',
      ];

      for (const key of requiredInProd) {
        if (!cfg[key]) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [key],
            message: `${String(key)} is required when NODE_ENV=production`,
          });
        }
      }
    }
  });

export type EnvConfig = z.infer<typeof envSchema>;

export function validateEnv(rawConfig: Record<string, unknown>): EnvConfig {
  const parsed = envSchema.safeParse(rawConfig);
  if (!parsed.success) {
    const formatted = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${formatted}`);
  }
  return parsed.data;
}
