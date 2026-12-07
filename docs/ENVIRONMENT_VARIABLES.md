# Environment Variables — Naillix Backend

Never commit `.env` files with real secrets. Store templates in `.env.example` and inject production secrets via GitHub Actions / secret manager.

---

## 1. Application & Server
| Variable | Required | Description | Dev Example |
| :--- | :---: | :--- | :--- |
| `NODE_ENV` | Yes | `development`, `test`, `production` | `development` |
| `PORT` | Yes | NestJS HTTP/WS port | `3000` |
| `API_CORS_ORIGINS` | Yes | Allowed frontend origins (comma-separated) | `http://localhost:3001` |
| `APP_TIMEZONE` | Yes | Default display timezone | `Africa/Cairo` |
| `SWAGGER_ENABLED` | No | Enable `/api/docs` (`false` in prod recommended) | `true` |

## 2. Database & Redis
| Variable | Required | Description | Dev Example |
| :--- | :---: | :--- | :--- |
| `DATABASE_URL` | Yes | PostgreSQL connection URI | `postgresql://postgres:postgres@localhost:5432/naillix` |
| `REDIS_URL` | Yes | Redis URI for cache, Socket.IO & BullMQ | `redis://localhost:6379` |

## 3. Authentication, OAuth & Encryption
| Variable | Required | Description |
| :--- | :---: | :--- |
| `JWT_ACCESS_SECRET` | Yes | Secret/key for 15-min access tokens (min 32 bytes) |
| `JWT_ACCESS_TTL` | Yes | e.g., `15m` |
| `JWT_REFRESH_SECRET` | Yes | Secret for signing/verifying refresh tokens |
| `JWT_REFRESH_TTL_DAYS` | Yes | Default `7` (`30` when `rememberMe=true`) |
| `DATA_ENCRYPTION_KEY` | Yes | 32-byte AES-256-GCM key for doctor IBAN encryption |
| `GOOGLE_CLIENT_ID` | Yes | Google OAuth client ID(s) |
| `APPLE_SERVICE_ID` | Cond. | Apple Sign In service ID (`[PENDING]` Apple dev account) |
| `APPLE_TEAM_ID` | Cond. | Apple Developer Team ID |

## 4. Private S3-Compatible Object Storage
| Variable | Required | Description |
| :--- | :---: | :--- |
| `S3_ENDPOINT` | Yes | MinIO (dev) or S3/R2 endpoint |
| `S3_REGION` | Yes | e.g., `auto` or `eu-central-1` |
| `S3_BUCKET` | Yes | Private bucket name (e.g., `naillix-private-media`) |
| `S3_ACCESS_KEY_ID` | Yes | Storage access key |
| `S3_SECRET_ACCESS_KEY` | Yes | Storage secret key |
| `S3_PRESIGNED_TTL_SEC` | Yes | Short-lived download URL TTL (default `300`) |

## 5. AI Inference Service (`apps/ai-service`)
| Variable | Required | Description |
| :--- | :---: | :--- |
| `AI_SERVICE_URL` | Yes | Internal FastAPI URL (e.g., `http://ai-service:8000`) |
| `AI_SERVICE_API_KEY` | Yes | Shared internal service authentication key |
| `AI_SERVICE_TIMEOUT_MS` | Yes | Request timeout (default `15000`) |
| `SCAN_MAX_PHOTOS_MOBILE` | Yes | Configurable limit (`3` per Figma mobile) |
| `SCAN_MAX_PHOTOS_WEB` | Yes | Configurable limit (`10` per Figma web, `[PENDING]` unification) |

## 6. Paymob Payment Gateway
| Variable | Required | Description |
| :--- | :---: | :--- |
| `PAYMOB_API_KEY` | Yes | Paymob account API key |
| `PAYMOB_SECRET_KEY` | Yes | Paymob Intention/Unified Checkout secret |
| `PAYMOB_PUBLIC_KEY` | Yes | Paymob client public key |
| `PAYMOB_HMAC_SECRET` | Yes | HMAC-SHA512 secret for webhook verification |
| `PAYMOB_INTEGRATION_CARD_ID` | Yes | Card integration ID (Visa/Mastercard/Meeza) |
| `PAYMOB_INTEGRATION_WALLET_ID` | Yes | Mobile wallet integration ID |
| `PAYMOB_INTEGRATION_KIOSK_ID` | Opt. | Aman / Masary / valU integration ID |

## 7. Notifications, Email & Telehealth Video
| Variable | Required | Description |
| :--- | :---: | :--- |
| `EMAIL_PROVIDER_API_KEY` | Yes | Resend / SES / SendGrid key (Mailpit SMTP in dev) |
| `EMAIL_FROM_ADDRESS` | Yes | Verified sender e.g., `noreply@naillix.com` |
| `FIREBASE_PROJECT_ID` | Yes | FCM project ID |
| `FIREBASE_CLIENT_EMAIL` | Yes | Firebase service account email |
| `FIREBASE_PRIVATE_KEY` | Yes | Firebase service account private key (escaped `\n`) |
| `VIDEO_PROVIDER` | Yes | `livekit` or `agora` (`[PENDING]`) |
| `LIVEKIT_WS_URL` / `LIVEKIT_API_KEY` / `LIVEKIT_API_SECRET` | Cond. | Required if LiveKit selected |
