# Environment Variables — Naillix Backend

Never commit `.env` files with real secrets. Store templates in `.env.example` and inject production secrets via GitHub Actions / secret manager.

## Appointment hold recovery

`BOOKING_RECOVERY_INTERVAL_MS` controls how often BullMQ reconciles elapsed unpaid holds with PostgreSQL. The default is 15000 milliseconds and the accepted range is 1000–60000. ADR-002 supplies the 15-minute default for BOOKING_HOLD_MINUTES. The worker uses `REDIS_URL` and `DATABASE_URL` in development. Tests require the separate test database and Redis index.

---

## 1. Application & Server
| Variable | Required | Default | Description |
| :--- | :---: | :--- | :--- |
| `NODE_ENV` | Yes | `development` | `development`, `test`, `production` |
| `PORT` | Yes | `3000` | NestJS HTTP/WS port |
| `API_CORS_ORIGINS` | Yes | `http://localhost:3001` | Allowed frontend origins (comma-separated) |
| `APP_TIMEZONE` | Yes | `Africa/Cairo` | Default display timezone |
| `SWAGGER_ENABLED` | No | `true` (`false` in prod) | Enable `/api/docs` |

## 2. Database & Redis (With Test Isolation)
| Variable | Required | Default | Description |
| :--- | :---: | :--- | :--- |
| `DATABASE_URL` | Prod: Yes | — | Primary PostgreSQL connection URI (`naillix_dev` in local dev) |
| `TEST_DATABASE_URL` | Test: Rec. | — | Isolated PostgreSQL test database (`naillix_test`) so automated tests never touch dev DB |
| `REDIS_URL` | Prod: Yes | — | Primary Redis URI (`redis://localhost:6379/0` in local dev) |
| `TEST_REDIS_URL` | Test: Rec. | — | Isolated Redis DB index (`redis://localhost:6379/1`) for automated test suites |

## 3. Authentication, JWT, Password Policy, OTP, Rate Limits & OAuth
| Variable | Required | Default | Description |
| :--- | :---: | :--- | :--- |
| `JWT_ACCESS_SECRET` | Prod: Yes | — | Secret key for HS256 access tokens (min 32 characters; never hardcoded) |
| `JWT_ACCESS_TTL` | No | `15m` | Human-readable TTL label |
| `JWT_ACCESS_TTL_SEC` | No | `900` | Access token lifetime in seconds (`60..3600`) |
| `JWT_REFRESH_SECRET` | Prod: Yes | — | Secret key for auth HMAC operations (min 32 characters) |
| `JWT_REFRESH_TTL_DAYS` | No | `7` | Standard refresh session lifetime in days |
| `JWT_REFRESH_REMEMBER_ME_TTL_DAYS` | No | `30` | Extended refresh session lifetime when `rememberMe=true` |
| `JWT_ISSUER` | No | `naillix-api` | Expected `iss` claim enforced on JWT verification |
| `JWT_AUDIENCE` | No | `naillix-clients` | Expected `aud` claim enforced on JWT verification |
| `PASSWORD_MIN_LENGTH` | No | `8` | Configurable minimum password length |
| `PASSWORD_MAX_LENGTH` | No | `128` | Configurable maximum password length |
| `PASSWORD_HISTORY_LIMIT` | No | `5` | Number of previous Argon2id hashes checked on reset/change |
| `ARGON2_MEMORY_COST_KIB` | No | `65536` | Argon2id memory cost in KiB (`65536` = 64 MB) |
| `ARGON2_TIME_COST` | No | `3` | Argon2id iteration count |
| `OTP_TTL_MINUTES` | No | `10` | 6-digit email OTP expiration window in minutes |
| `OTP_MAX_ATTEMPTS` | No | `5` | Max failed OTP verification attempts before code invalidation |
| `OTP_RESEND_COOLDOWN_SEC` | No | `60` | Minimum cooldown seconds between OTP resend requests |
| `OTP_MAX_RESENDS_PER_HOUR` | No | `5` | Max OTP emails per address & purpose per hour |
| `PASSWORD_RESET_TOKEN_TTL_MINUTES` | No | `10` | Single-use `resetToken` expiration in minutes |
| `AUTH_RATE_LIMIT_WINDOW_SEC` | No | `60` | Default auth endpoint rate-limit window |
| `AUTH_RATE_LIMIT_MAX_REQUESTS` | No | `25` | Default max requests per IP per window |
| `AUTH_LOGIN_MAX_FAILURES` | No | `5` | Failed sign-in attempts before temporary lockout |
| `AUTH_LOGIN_LOCKOUT_SEC` | No | `900` | Temporary brute-force lockout duration (`900` = 15 min) |
| `DATA_ENCRYPTION_KEY` | Prod: Yes | — | 32+ char AES-256-GCM key for sensitive field encryption |
| `GOOGLE_CLIENT_ID` | Cond. | — | Google OAuth audience (`PENDING_CONFIGURATION` if unset) |
| `GOOGLE_JWKS_URL` | No | `https://www.googleapis.com/oauth2/v3/certs` | Google OIDC JWKS endpoint |
| `APPLE_SERVICE_ID` | Cond. | — | Apple Sign In audience (`PENDING_CONFIGURATION` if unset) |
| `APPLE_TEAM_ID` | Cond. | — | Apple Developer Team ID |
| `APPLE_JWKS_URL` | No | `https://appleid.apple.com/auth/keys` | Apple OIDC JWKS endpoint |

## 4. Private S3-Compatible Object Storage (MinIO Local Dev & Test Isolation)
| Variable | Required | Default | Description |
| :--- | :---: | :--- | :--- |
| `S3_ENDPOINT` | Prod: Yes | `http://localhost:9000` | MinIO (dev) or AWS S3 / Cloudflare R2 endpoint |
| `S3_REGION` | No | `us-east-1` | S3 signing region |
| `S3_BUCKET` | Prod: Yes | `naillix-private-media` | Primary private bucket name |
| `TEST_S3_BUCKET` | Test: Rec. | `naillix-test-media` | Isolated S3/MinIO bucket automatically used when `NODE_ENV=test` or `JEST_WORKER_ID` is set |
| `S3_FORCE_PATH_STYLE` | No | `true` | Path-style S3 addressing (required for local MinIO) |
| `S3_ACCESS_KEY_ID` | Prod: Yes | — | Storage access key (`MINIO_ROOT_USER` in `docker-compose.yml`) |
| `S3_SECRET_ACCESS_KEY` | Prod: Yes | — | Storage secret key (`MINIO_ROOT_PASSWORD` in `docker-compose.yml`) |
| `S3_PRESIGNED_TTL_SEC` | No | `300` | Default short-lived presigned download URL TTL in seconds |
| `VERIFICATION_DOC_MAX_BYTES` | No | `10485760` | Configurable max verification document upload size in bytes (10 MB default; `1024..26214400`) |
| `AVATAR_MAX_BYTES` | No | `10485760` | Configurable max avatar image size in bytes (10 MB default; `1024..26214400`) |
| `MINIO_API_PORT` | No | `9000` | Local Docker host port mapped to MinIO S3 API |
| `MINIO_CONSOLE_PORT` | No | `9001` | Local Docker host port mapped to MinIO Web Console |

## 5. AI Inference Service (`apps/ai-service`)
| Variable | Required | Description |
| :--- | :---: | :--- |
| `AI_SERVICE_URL` | Yes | Internal FastAPI URL (default `http://localhost:8000`) |
| `AI_SERVICE_API_KEY` | Required for inference | Same private value in Nest and FastAPI. |
| `AI_MODEL_MODE` | No | real by default. mock requires an explicit test or development Python runtime. |
| `AI_MODEL_DIR` | Real mode | Trusted read-only release directory on the host or mount source for the Compose model overlay. |
| `AI_FOCUS_MIN_VARIANCE` | No | Optional approved focus cutoff. Empty disables the numerical gate. |
| `SCAN_CLIENT_POLICY` | No | Server-selected mobile (default) or web. |
| `S3_SERVICE_ENDPOINT` | Compose API | Storage endpoint resolvable by the container and clients using signed image links. |
| `SCAN_JOB_ATTEMPTS` | No | 1 through 8, default 3. |
| `SCAN_JOB_TIMEOUT_MS` | No | Total per-attempt deadline, default 120000. |
| `AI_SERVICE_TIMEOUT_MS` | No | Request timeout (default `15000`) |
| `SCAN_MAX_PHOTOS_MOBILE` | No | Configurable limit (`3` per Figma mobile) |
| `SCAN_MAX_PHOTOS_WEB` | No | Configurable limit (`10` per Figma web, `[PENDING]` unification) |

## 6. Paymob Payment Gateway
| Variable | Required | Description |
| :--- | :---: | :--- |
| `PAYMOB_API_KEY` / `PAYMOB_SECRET_KEY` / `PAYMOB_PUBLIC_KEY` | Cond. | Paymob API & Unified Checkout keys |
| `PAYMOB_HMAC_SECRET` | Prod: Yes | HMAC-SHA512 secret for webhook verification |
| `PAYMOB_INTEGRATION_CARD_ID` / `WALLET_ID` / `KIOSK_ID` | Cond. | Paymob payment method integration IDs |

## 7. Notifications, SMTP / Mailpit & Telehealth Video
| Variable | Required | Default | Description |
| :--- | :---: | :--- | :--- |
| `SMTP_HOST` | No | `localhost` | Mailpit SMTP host in local dev |
| `SMTP_PORT` | No | `1025` | Mailpit SMTP port in local dev |
| `SMTP_SECURE` | No | `false` | TLS toggle for SMTP relay |
| `SMTP_USER` / `SMTP_PASSWORD` | Opt. | — | Optional SMTP relay credentials |
| `EMAIL_FROM_ADDRESS` | No | `noreply@naillix.local` | Verified sender address |
| `EMAIL_PROVIDER_API_KEY` | Opt. | — | External transactional email API key |
| `FIREBASE_PROJECT_ID` / `CLIENT_EMAIL` / `PRIVATE_KEY` | Cond. | — | FCM push notification credentials |
| `BOOKING_HOLD_MINUTES` | No | 15 | ADR-002 default, 1–1440 minutes for new holds. Existing records use the stored deadline. |
| `VIDEO_PROVIDER` | No | livekit | LiveKit implementation. Selecting Agora leaves video pending configuration. |
| `LIVEKIT_API_URL` | Video | — | Private SFU control URL. HTTPS in production. |
| `VIDEO_TOKEN_TTL_SECONDS` | No | 60 | 5–300 seconds, additionally capped at booked end. |
| `NAILLIX_API_PORT` | Local video Compose | 3000 | Host API port used by webhooks and admission. |
| `LIVEKIT_WS_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | Video | — | Public gated signaling URL (WSS in production), private service key and secret of at least 32 characters. |

## Phase 10 chat settings

| Setting | Default | Scope |
|---|---:|---|
| CHAT_CHANNEL_PREFIX | naillix | Deployment-specific prefix for adapter channels and ephemeral keys. Environment and Redis DB number are appended |
| CHAT_FOLLOWUP_MINUTES | 0 | Configurable completed-visit grace, up to 10080 minutes. Product approval remains pending |
| CHAT_PRESENCE_SECONDS | 45 | Online heartbeat expiry, 10-300 seconds. Recent last-seen expires after four periods |
| CHAT_CONNECT_PER_MIN | 60 | Engine connections per immediate peer IP and namespace admissions per IP (separate counters) |
| CHAT_JOIN_PER_MIN | 40 | Room and presence commands per user |
| CHAT_SEND_PER_MIN | 40 | Sends and receipt writes per user across transports |
| CHAT_UPLOAD_PER_MIN | 6 | Multipart submissions per user |
| CHAT_INVALID_PER_MIN | 8 | Invalid or unauthorized socket commands per user before disconnect |
| CHAT_PACKET_BYTES | 32768 | Engine.IO maximum packet size, 8192-65536 bytes |
| CHAT_DOWNLOAD_SECONDS | 60 | Private image grant, 1-300 seconds |

The existing API origin allowlist applies to browser upgrades. Test fixtures select TEST_DATABASE_URL, TEST_REDIS_URL and TEST_S3_BUCKET. Images have a fixed 5 MiB limit and text a 4000-character limit.

## Paymob Egypt configuration

`PAYMOB_MODE` defaults to `disabled`. Sandbox requires a nonproduction process, test keys, the positive transaction owner `PAYMOB_OWNER_ID` and merchant profile `PAYMOB_MERCHANT_ID`, the card integration ID and an HTTPS `PAYMOB_CALLBACK_URL`. Live mode requires production and live key prefixes. Set `PAYMOB_API_KEY`, `PAYMOB_SECRET_KEY`, `PAYMOB_PUBLIC_KEY`, `PAYMOB_HMAC_SECRET`, `PAYMOB_INTEGRATION_CARD_ID` and the merchant-enabled optional `PAYMOB_INTEGRATION_WALLET_ID`, `PAYMOB_INTEGRATION_AMAN_ID`, `PAYMOB_INTEGRATION_MASARY_ID`, `PAYMOB_INTEGRATION_VALU_ID`. The existing generic kiosk ID is reserved. [Sandbox setup](PAYMOB_SANDBOX_SETUP.md).

## Phase 12 subscription configuration

`SUBSCRIPTION_CHECKOUT_SECONDS` sets the local checkout lifetime from 60 to 3600 seconds, default 1800. `PLUS_REPORT_ACCESS` defaults to true to preserve the existing Plus report path. Set it to false to require an existing per-scan unlock for full patient reports. Configure the existing Paymob credentials separately for merchant acceptance. Worker processes share the existing isolated Redis configuration.

## Phase 13 settlement configuration

| Variable | Default and validation |
|---|---|
| SETTLEMENT_TIMEZONE | Africa/Cairo, valid IANA zone |
| SETTLEMENT_CUTOFF | Blank. Set an approved local HH:mm to activate weekly preparation |
| APPROVED_COMMISSION | Blank. Approved version, integer basis points and effective UTC instant as defined in [commission policy](COMMISSION_POLICY.md) |
| BANK_ENCRYPTION_KEY | Blank disables writes. Dedicated random 32-byte key encoded as 64 hexadecimal characters |
| SETTLEMENT_REVIEWERS | Blank. Comma-separated administrator UUIDs for reads and exports |
| SETTLEMENT_APPROVERS | Blank. Administrator UUIDs for approval and review holds |
| SETTLEMENT_OPERATORS | Blank. Administrator UUIDs for dispatch requests |

Apply configuration through controlled deployment and restart all API instances consistently. No environment flag enables the test payout adapter. Avoid using the application roles as database owners in production.

## Phase 14 notifications & Firebase FCM configuration

| Variable | Default / Validation | Description |
|---|---|---|
| `FIREBASE_PROJECT_ID` | Blank (`PENDING_CONFIGURATION`) | Firebase project ID (all three of `PROJECT_ID`, `CLIENT_EMAIL`, `PRIVATE_KEY` must be set together if not using ADC) |
| `FIREBASE_CLIENT_EMAIL` | Blank | Firebase Service Account client email |
| `FIREBASE_PRIVATE_KEY` | Blank | Firebase Service Account PEM private key (`\n`-escaped in env); never commit JSON keys |
| `FIREBASE_USE_ADC` | `false` | Set `true` on GCP/Cloud Run/GKE to use Application Default Credentials instead of explicit Service Account key |
| `NOTIFICATION_QUEUE_CONCURRENCY` | `5` (1–50) | BullMQ `notifications-dispatch` worker concurrency |
| `NOTIFICATION_MAX_ATTEMPTS` | `5` (1–10) | Max retry attempts per delivery before dead-lettering |
| `NOTIFICATION_JOB_TIMEOUT_MS` | `30000` (5000–120000) | Per-job delivery timeout in milliseconds |
| `NOTIFICATION_POLL_INTERVAL_MS` | `5000` (1000–60000) | Domain event consumer poll interval (`audit_logs`, `chat_events`) |
| `NOTIFICATION_RECONCILE_INTERVAL_MS` | `60000` (5000–300000) | Reconciliation sweep interval for undelivered/retryable notifications |
| `APPOINTMENT_REMINDER_LEAD_MINUTES` | Blank (disabled) | Positive integer (1–10080) enables scheduled appointment reminders; blank keeps reminders disabled pending product approval |
| `SUBSCRIPTION_EXPIRING_LEAD_DAYS` | Blank (disabled) | Positive integer (1–30) enables subscription expiring reminders; blank keeps reminders disabled pending product approval |
| `CHAT_SUPPRESS_PUSH_WHEN_ONLINE` | `true` | Suppresses redundant push notifications when the recipient has an active `/notifications` or `/chat` online session |

## Phase 15 admin dashboard configuration

| Variable | Default / Validation | Description |
|---|---|---|
| `ADMIN_INVITATION_EXPIRY_HOURS` | `48` (1–168) | Single-use expiration window in hours for administrator and doctor invitation tokens |
| `ADMIN_EXPORT_MAX_ROWS` | `5000` (100–25000) | Hard upper bound on rows returned per administrative CSV export |

## Phase 16 security hardening configuration

| Variable | Default / Validation | Description |
|---|---|---|
| `ADMIN_MFA_REQUIRED` | `false` (dev/test); set `true` in production | Enforces enrolled TOTP MFA + recent step-up on sensitive admin mutations |
| `ADMIN_MFA_STEPUP_TTL_SEC` | `900` (60–3600) | Freshness window in seconds for admin MFA step-up grant in Redis |
| `CLAMAV_HOST` | Blank | ClamAV `clamd` hostname (enables TCP `INSTREAM` scanning + automatic fail-closed) |
| `CLAMAV_PORT` | `3310` (1–65535) | ClamAV `clamd` TCP port |
| `CLAMAV_TIMEOUT_MS` | `10000` (500–60000) | ClamAV scan socket timeout |
| `CLAMAV_MAX_BYTES` | `26214400` (25 MiB) | Maximum file size forwarded to ClamAV |
| `MALWARE_SCAN_FAIL_CLOSED` | `false` (dev/test); set `true` in production | Rejects sensitive document uploads (`503`) if scanner is unconfigured or unreachable |
