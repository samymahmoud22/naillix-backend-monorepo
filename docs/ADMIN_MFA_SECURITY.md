# Administrator MFA Security Architecture — Naillix

- **Algorithm:** RFC 6238 / RFC 4226 TOTP (HMAC-SHA1, 6 digits, 30-second step, ±1 step skew window, timing-safe comparison via `node:crypto.timingSafeEqual`).
- **Secret Storage:** 20-byte random Base32 secret encrypted at rest with **AES-256-GCM** (`admin_mfa_credentials.secret_ciphertext`, unique 12-byte random IV + auth tag). Plaintext secret is shown once during enrollment (`POST /api/v1/admin/mfa/enroll`) and never retrievable again.
- **Replay Prevention:** `admin_mfa_credentials.last_used_step` enforces strictly monotonic step acceptance (`matchedStep > lastUsedStep`); replaying a valid 6-digit code within the same 30-second window returns `409 Conflict`.
- **Brute-Force Protection:** Redis rate limits on `/enroll`, `/confirm`, `/verify` (10/5m), `/recovery` (5/5m), `/disable` (5/5m), plus DB-backed 5-attempt lockout for 15 minutes (`locked_until`).
- **Recovery Codes:** 8 single-use codes (`XXXXX-XXXXX`) generated on `POST /confirm`, stored solely as `SHA-256` hashes in `admin_mfa_recovery_codes`, atomically consumed (`WHERE used_at IS NULL`) on `POST /recovery`, and rejected on reuse (`401`).
- **Step-Up Enforcement (`@RequireRecentMfa()`):** Protected high-risk routes check `mfa:verified:<userId>:<sessionId>` in Redis (TTL `ADMIN_MFA_STEPUP_TTL_SEC`, default 900s). Set `ADMIN_MFA_REQUIRED=true` in production.
- **No Bypass Endpoints:** Disabling MFA (`POST /disable`) requires BOTH the administrator's current password AND an active MFA step-up session. Emergency recovery for lost devices + exhausted recovery codes must be performed via audited infrastructure database maintenance.
