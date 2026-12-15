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

    CHAT_FOLLOWUP_MINUTES: z.coerce.number().int().min(0).max(10080).default(0),
    CHAT_PRESENCE_SECONDS: z.coerce.number().int().min(10).max(300).default(45),
    CHAT_CONNECT_PER_MIN: z.coerce.number().int().positive().max(10000).default(60),
    CHAT_JOIN_PER_MIN: z.coerce.number().int().positive().max(1000).default(40),
    CHAT_SEND_PER_MIN: z.coerce.number().int().positive().max(1000).default(40),
    CHAT_UPLOAD_PER_MIN: z.coerce.number().int().positive().max(100).default(6),
    CHAT_INVALID_PER_MIN: z.coerce.number().int().positive().max(100).default(8),
    CHAT_PACKET_BYTES: z.coerce.number().int().min(8192).max(65536).default(32768),
    CHAT_DOWNLOAD_SECONDS: z.coerce.number().int().min(1).max(300).default(60),
    CHAT_CHANNEL_PREFIX: z
      .string()
      .regex(/^[a-zA-Z0-9_-]{1,48}$/)
      .default('naillix'),
    // Database & Redis (plus isolated test overrides)
    DATABASE_URL: optionalNonEmptyString,
    TEST_DATABASE_URL: optionalNonEmptyString,
    REDIS_URL: optionalNonEmptyString,
    TEST_REDIS_URL: optionalNonEmptyString,

    // Auth, JWT, Password Policy, OTP, Rate Limiting & OAuth (never hardcode secrets)
    JWT_ACCESS_SECRET: secretMin32Optional,
    JWT_ACCESS_TTL: z.string().min(2).default('15m'),
    JWT_ACCESS_TTL_SEC: z.coerce.number().int().min(60).max(3600).default(900),
    JWT_REFRESH_SECRET: secretMin32Optional,
    JWT_REFRESH_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(7),
    JWT_REFRESH_REMEMBER_ME_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(30),
    JWT_ISSUER: z.string().min(2).default('naillix-api'),
    JWT_AUDIENCE: z.string().min(2).default('naillix-clients'),

    PASSWORD_MIN_LENGTH: z.coerce.number().int().min(8).max(64).default(8),
    PASSWORD_MAX_LENGTH: z.coerce.number().int().min(32).max(256).default(128),
    PASSWORD_HISTORY_LIMIT: z.coerce.number().int().min(1).max(20).default(5),
    ARGON2_MEMORY_COST_KIB: z.coerce.number().int().min(16384).max(262144).default(65536),
    ARGON2_TIME_COST: z.coerce.number().int().min(2).max(10).default(3),

    OTP_TTL_MINUTES: z.coerce.number().int().min(1).max(60).default(10),
    OTP_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(5),
    OTP_RESEND_COOLDOWN_SEC: z.coerce.number().int().min(5).max(600).default(60),
    OTP_MAX_RESENDS_PER_HOUR: z.coerce.number().int().min(1).max(20).default(5),
    PASSWORD_RESET_TOKEN_TTL_MINUTES: z.coerce.number().int().min(1).max(60).default(10),

    AUTH_RATE_LIMIT_WINDOW_SEC: z.coerce.number().int().min(5).max(3600).default(60),
    AUTH_RATE_LIMIT_MAX_REQUESTS: z.coerce.number().int().min(3).max(500).default(25),
    AUTH_LOGIN_MAX_FAILURES: z.coerce.number().int().min(3).max(20).default(5),
    AUTH_LOGIN_LOCKOUT_SEC: z.coerce.number().int().min(30).max(86400).default(900),

    DATA_ENCRYPTION_KEY: secretMin32Optional,
    GOOGLE_CLIENT_ID: optionalNonEmptyString,
    GOOGLE_JWKS_URL: z.string().url().default('https://www.googleapis.com/oauth2/v3/certs'),
    APPLE_SERVICE_ID: optionalNonEmptyString,
    APPLE_TEAM_ID: optionalNonEmptyString,
    APPLE_JWKS_URL: z.string().url().default('https://appleid.apple.com/auth/keys'),

    BOOKING_RECOVERY_INTERVAL_MS: z.coerce.number().int().min(1000).max(60000).default(15000),

    // Private S3-Compatible Storage (plus isolated test bucket)
    S3_ENDPOINT: z
      .string()
      .url()
      .optional()
      .or(z.literal(''))
      .transform((v) => v || undefined),
    S3_REGION: z.string().min(1).default('us-east-1'),
    S3_BUCKET: optionalNonEmptyString,
    TEST_S3_BUCKET: optionalNonEmptyString,
    S3_FORCE_PATH_STYLE: booleanFromEnv.default(true),
    S3_ACCESS_KEY_ID: optionalNonEmptyString,
    S3_SECRET_ACCESS_KEY: optionalNonEmptyString,
    S3_PRESIGNED_TTL_SEC: z.coerce.number().int().min(60).max(3600).default(300),
    VERIFICATION_DOC_MAX_BYTES: z.coerce
      .number()
      .int()
      .min(1024)
      .max(25 * 1024 * 1024)
      .default(10 * 1024 * 1024),
    AVATAR_MAX_BYTES: z.coerce
      .number()
      .int()
      .min(1024)
      .max(25 * 1024 * 1024)
      .default(10 * 1024 * 1024),

    // AI Inference Service
    AI_SERVICE_URL: z.string().url().default('http://localhost:8000'),
    AI_SERVICE_API_KEY: optionalNonEmptyString,
    AI_SERVICE_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120000).default(15000),
    SCAN_CLIENT_POLICY: z.enum(['mobile', 'web']).default('mobile'),
    SCAN_MAX_PHOTOS_MOBILE: z.coerce.number().int().min(1).max(3).default(3),
    SCAN_MAX_PHOTOS_WEB: z.coerce.number().int().min(1).max(10).default(10),
    SCAN_JOB_ATTEMPTS: z.coerce.number().int().min(1).max(8).default(3),
    SCAN_JOB_TIMEOUT_MS: z.coerce.number().int().min(1000).max(600000).default(120000),

    SETTLEMENT_CUTOFF: optionalNonEmptyString.refine(
      (v) => !v || /^([01]\d|2[0-3]):[0-5]\d$/.test(v),
    ),
    SETTLEMENT_TIMEZONE: z
      .string()
      .default('Africa/Cairo')
      .refine((v) => {
        try {
          new Intl.DateTimeFormat('en', { timeZone: v });
          return !/^[+-]/.test(v);
        } catch {
          return false;
        }
      }),
    APPROVED_COMMISSION: optionalNonEmptyString.refine(
      (v) =>
        !v ||
        (/^[A-Za-z0-9_-]{1,48}:(?:10000|[0-9]{1,4}):\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(
          v,
        ) &&
          Number.isFinite(Date.parse(v.slice(v.indexOf(':', v.indexOf(':') + 1) + 1)))),
    ),
    BANK_ENCRYPTION_KEY: optionalNonEmptyString.refine((v) => !v || /^[a-fA-F0-9]{64}$/.test(v)),
    SETTLEMENT_REVIEWERS: optionalNonEmptyString,
    SETTLEMENT_APPROVERS: optionalNonEmptyString,
    SETTLEMENT_OPERATORS: optionalNonEmptyString,
    SUBSCRIPTION_CHECKOUT_SECONDS: z.coerce.number().int().min(60).max(3600).default(1800),
    PLUS_REPORT_ACCESS: booleanFromEnv.default(true),
    // Paymob
    PAYMOB_MODE: z.enum(['disabled', 'sandbox', 'live']).default('disabled'),
    PAYMOB_OWNER_ID: optionalNonEmptyString,
    PAYMOB_MERCHANT_ID: optionalNonEmptyString,
    PAYMOB_INTEGRATION_AMAN_ID: optionalNonEmptyString,
    PAYMOB_INTEGRATION_MASARY_ID: optionalNonEmptyString,
    PAYMOB_INTEGRATION_VALU_ID: optionalNonEmptyString,
    PAYMOB_CALLBACK_URL: optionalNonEmptyString,
    PAYMOB_API_KEY: optionalNonEmptyString,
    PAYMOB_SECRET_KEY: optionalNonEmptyString,
    PAYMOB_PUBLIC_KEY: optionalNonEmptyString,
    PAYMOB_HMAC_SECRET: optionalNonEmptyString,
    PAYMOB_INTEGRATION_CARD_ID: optionalNonEmptyString,
    PAYMOB_INTEGRATION_WALLET_ID: optionalNonEmptyString,
    PAYMOB_INTEGRATION_KIOSK_ID: optionalNonEmptyString,

    // Notifications, SMTP/Mailpit & Telehealth Video
    SMTP_HOST: z.string().min(1).default('localhost'),
    SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(1025),
    SMTP_SECURE: booleanFromEnv.default(false),
    SMTP_USER: optionalNonEmptyString,
    SMTP_PASSWORD: optionalNonEmptyString,
    EMAIL_PROVIDER_API_KEY: optionalNonEmptyString,
    EMAIL_FROM_ADDRESS: z.string().email().default('noreply@naillix.local'),
    FIREBASE_PROJECT_ID: optionalNonEmptyString,
    FIREBASE_CLIENT_EMAIL: optionalNonEmptyString,
    FIREBASE_PRIVATE_KEY: optionalNonEmptyString,
    FIREBASE_USE_ADC: booleanFromEnv.default(false),
    NOTIFICATION_QUEUE_CONCURRENCY: z.coerce.number().int().min(1).max(50).default(5),
    NOTIFICATION_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(5),
    NOTIFICATION_JOB_TIMEOUT_MS: z.coerce.number().int().min(1000).max(60000).default(15000),
    NOTIFICATION_POLL_INTERVAL_MS: z.coerce.number().int().min(500).max(60000).default(3000),
    NOTIFICATION_RECONCILE_INTERVAL_MS: z.coerce
      .number()
      .int()
      .min(5000)
      .max(600000)
      .default(60000),
    APPOINTMENT_REMINDER_LEAD_MINUTES: z
      .union([z.literal(''), z.coerce.number().int().positive().max(10080)])
      .optional()
      .transform((v) => (typeof v === 'number' ? v : undefined)),
    SUBSCRIPTION_EXPIRING_LEAD_DAYS: z
      .union([z.literal(''), z.coerce.number().int().positive().max(30)])
      .optional()
      .transform((v) => (typeof v === 'number' ? v : undefined)),
    CHAT_SUPPRESS_PUSH_WHEN_ONLINE: booleanFromEnv.default(false),
    BOOKING_HOLD_MINUTES: z.coerce.number().int().positive().max(1440).default(15),
    LIVEKIT_API_URL: optionalNonEmptyString,
    VIDEO_TOKEN_TTL_SECONDS: z.coerce.number().int().min(5).max(300).default(60),
    VIDEO_PROVIDER: z.enum(['livekit', 'agora']).default('livekit'),
    LIVEKIT_WS_URL: optionalNonEmptyString,
    LIVEKIT_API_KEY: optionalNonEmptyString,
    LIVEKIT_API_SECRET: secretMin32Optional,
    ADMIN_INVITATION_EXPIRY_HOURS: z.coerce.number().int().min(1).max(168).default(48),
    ADMIN_EXPORT_MAX_ROWS: z.coerce.number().int().min(100).max(25000).default(5000),
    ADMIN_MFA_REQUIRED: booleanFromEnv.default(false),
    ADMIN_MFA_STEPUP_TTL_SEC: z.coerce.number().int().min(60).max(3600).default(900),
    CLAMAV_HOST: optionalNonEmptyString,
    CLAMAV_PORT: z.coerce.number().int().min(1).max(65535).default(3310),
    CLAMAV_TIMEOUT_MS: z.coerce.number().int().min(500).max(60000).default(10000),
    CLAMAV_MAX_BYTES: z.coerce.number().int().min(1024).max(52428800).default(26214400),
    MALWARE_SCAN_FAIL_CLOSED: booleanFromEnv.default(false),
  })
  .transform((cfg) => ({
    ...cfg,
    SWAGGER_ENABLED: cfg.SWAGGER_ENABLED ?? cfg.NODE_ENV !== 'production',
  }))
  .superRefine((cfg, ctx) => {
    if (cfg.PAYMOB_MODE !== 'disabled') {
      const live = cfg.PAYMOB_MODE === 'live';
      if (
        live !== (cfg.NODE_ENV === 'production') ||
        !cfg.PAYMOB_SECRET_KEY?.startsWith(live ? 'sk_live_' : 'sk_test_') ||
        !cfg.PAYMOB_PUBLIC_KEY?.startsWith(live ? 'pk_live_' : 'pk_test_') ||
        !cfg.PAYMOB_HMAC_SECRET ||
        !cfg.PAYMOB_API_KEY ||
        !/^[1-9]\d*$/.test(cfg.PAYMOB_OWNER_ID ?? '') ||
        !/^[1-9]\d*$/.test(cfg.PAYMOB_MERCHANT_ID ?? '') ||
        !/^[1-9]\d*$/.test(cfg.PAYMOB_INTEGRATION_CARD_ID ?? '') ||
        !cfg.PAYMOB_CALLBACK_URL?.startsWith('https://')
      ) {
        ctx.addIssue({
          code: 'custom',
          message: 'Invalid Paymob environment or merchant configuration',
        });
      }
    }
    if (cfg.FIREBASE_CLIENT_EMAIL || cfg.FIREBASE_PRIVATE_KEY) {
      if (!cfg.FIREBASE_PROJECT_ID || !cfg.FIREBASE_CLIENT_EMAIL || !cfg.FIREBASE_PRIVATE_KEY) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['FIREBASE_PROJECT_ID'],
          message:
            'FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, and FIREBASE_PRIVATE_KEY must all be set together',
        });
      }
    }
    if (cfg.NODE_ENV === 'production') {
      if (cfg.LIVEKIT_WS_URL && !cfg.LIVEKIT_WS_URL.startsWith('wss://')) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['LIVEKIT_WS_URL'],
          message: 'Production signaling requires wss',
        });
      }
      if (cfg.LIVEKIT_API_URL && !cfg.LIVEKIT_API_URL.startsWith('https://')) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['LIVEKIT_API_URL'],
          message: 'Production room service requires HTTPS',
        });
      }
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

      if (cfg.API_CORS_ORIGINS.split(',').some((o) => o.trim() === '*')) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['API_CORS_ORIGINS'],
          message: 'Wildcard CORS origin "*" is forbidden when NODE_ENV=production',
        });
      }
      if (!cfg.ADMIN_MFA_REQUIRED) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['ADMIN_MFA_REQUIRED'],
          message: 'ADMIN_MFA_REQUIRED must be true when NODE_ENV=production',
        });
      }
      if (cfg.DATABASE_URL && /naillix_dev_password|postgres:postgres@/i.test(cfg.DATABASE_URL)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['DATABASE_URL'],
          message: 'Default development database credentials are forbidden in production',
        });
      }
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
