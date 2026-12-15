# Naillix Backend — Secrets Rotation Guide

| Secret / Key | Rotation Cadence | Procedure & Impact |
| :--- | :--- | :--- |
| `JWT_ACCESS_SECRET` | 90 days or incident | Rotate in secret manager and restart API; active access tokens expire within 15 min (clients silently refresh). |
| `JWT_REFRESH_SECRET` | 180 days or incident | Rotate and revoke active sessions; users re-authenticate cleanly. |
| `ADMIN_MFA_ENCRYPTION_KEY` | Annual / incident | Decrypt `admin_mfa_secrets` with old key and re-encrypt with new key in an offline maintenance job before cutover. |
| `BANK_ACCOUNT_ENCRYPTION_KEY` | Annual / incident | Re-encrypt `doctor_bank_accounts` ciphertext in a single transactional migration script; never log plaintext IBANs. |
| `DEVICE_TOKEN_ENCRYPTION_KEY` | Annual / incident | Re-encrypt `device_registrations` tokens or invalidate tokens so mobile clients re-register on next launch. |
| `AI_SERVICE_API_KEY` | 90 days | Update on both `ai-service` and `api` simultaneously during rolling restart. |
| `PAYMOB_HMAC_SECRET` / `PAYMOB_API_KEY` | Per Paymob portal policy | Update secret manager immediately after rotating in Paymob dashboard; verify webhook HMAC test event. |
| `DATABASE_URL` / `REDIS_PASSWORD` / `S3_SECRET_ACCESS_KEY` | 90–180 days | Create new credential, deploy updated secret, verify `/api/v1/health/ready`, revoke old credential. |
