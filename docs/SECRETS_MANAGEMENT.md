# Secrets Management — Naillix Backend

## 1. Secret Categories
- **Authentication:** `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` (separate >= 32-char secrets).
- **Field-Level Encryption:** `DATA_ENCRYPTION_KEY` (FCM tokens & Admin MFA TOTP secrets), `BANK_ENCRYPTION_KEY` (dedicated 64-hex-char / 32-byte key for doctor IBAN ciphertext).
- **Infrastructure:** `DATABASE_URL`, `REDIS_URL`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `SMTP_PASSWORD`.
- **External Providers:** `GOOGLE_CLIENT_SECRET`, `APPLE_PRIVATE_KEY`, `PAYMOB_API_KEY`, `PAYMOB_SECRET_KEY`, `PAYMOB_HMAC_SECRET`, `LIVEKIT_API_SECRET`, `FIREBASE_PRIVATE_KEY`, `AI_SERVICE_API_KEY`.

## 2. Phase 16 Local Secret Hygiene Audit
- Verified `.env` is excluded by `.gitignore` (`git check-ignore -v .env`).
- Executed local regex pattern scan across all Git-tracked files (`apps/`, `docs/`, `scripts/`, `.env.example`, `docker-compose*.yml`) for PEM private keys, AWS access keys, live Stripe keys, and Google API keys: **`SECRET_PATTERN_MATCHES=0`**.
- Production `env.validation.ts` rejects missing required secrets, wildcard `*` CORS, and default dev database credentials.
- Production secrets MUST be injected at runtime via a secret manager (AWS Secrets Manager / GCP Secret Manager / Vault) and NEVER baked into Docker images.
