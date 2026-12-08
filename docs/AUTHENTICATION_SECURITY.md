# Authentication & Authorization Security Architecture — Naillix Backend

---

## 1. Defense-in-Depth Guard Pipeline (Deny-by-Default)

Registered globally via `APP_GUARD` in `AppModule` in strict execution order:

1. **`AuthRateLimitGuard`:** Redis atomic Lua `INCR` + `EXPIRE` fixed-window limiter per `(endpointPrefix, clientIp)`. Sets `X-RateLimit-Limit`, `X-RateLimit-Remaining`, and `Retry-After` (`429 Too Many Requests`).
2. **`JwtAuthGuard` (Deny-by-Default):**
   - Rejects every route without a valid Bearer token unless explicitly decorated with `@Public()`.
   - Verifies signature, `algorithms: ['HS256']`, `iss` (`JWT_ISSUER`), `aud` (`JWT_AUDIENCE`), and `exp`.
   - Checks Redis immediate revocation markers (`auth:revoked:jti:<jti>`, `auth:revoked:sid:<sid>`, `auth:revoked:user_before:<userId>`).
   - Verifies live DB `users.status` (`suspended` -> `403`, `deleted` -> `401`), `email_verified_at` (`null` -> `403`), and `refresh_tokens` session liveness (`revoked_at === null` and `expires_at > NOW()`).
3. **`RolesGuard`:** Enforces `@Roles(UserRole.patient | UserRole.doctor | UserRole.admin)` -> `403 Forbidden` on cross-role access.
4. **`VerifiedDoctorGuard`:** Enforces `@RequireVerifiedDoctor()` -> `403 Forbidden` unless `role === 'doctor'` AND `doctor_profiles.verification_status === 'verified'`.

---

## 2. Cryptographic & Storage Controls

| Asset | Control | Storage Format |
| :--- | :--- | :--- |
| **Passwords** | Argon2id (`memoryCost=64 MiB` default, `timeCost=3`, `parallelism=1`) | `$argon2id$v=19$...` in `users.password_hash` & `password_history` |
| **Access Tokens** | Short-lived (`15m`) HS256 JWT; minimal claims (`sub`, `role`, `sid`, `jti`) — **zero PII or medical data** | Stateless client bearer token; revoked `jti`/`sid` tracked in Redis |
| **Refresh Tokens** | 48-byte CSPRNG (`crypto.randomBytes(48)`), single-use rotation | SHA-256 hex digest (`refresh_tokens.token_hash`, `@unique`) |
| **6-Digit Email OTPs** | `crypto.randomInt(100000, 1000000)`, purpose-bound, 10-min TTL, max 5 attempts | Keyed HMAC-SHA256 digest (`email:purpose:code`) + `timingSafeEqual` |
| **Password Reset Tokens** | 32-byte CSPRNG single-use token, 10-min TTL | SHA-256 hex key in Redis consumed atomically via `GETDEL` |

---

## 3. Concurrency, Enumeration & Abuse Protections

- **Concurrent Refresh Race & Theft Protection:** `TokenSessionService.rotateRefreshToken` locks the `refresh_tokens` row with `SELECT ... FOR UPDATE` inside an ACID transaction. Concurrent duplicate refresh calls serialize cleanly; any attempt to reuse an already-rotated token commits full `family_id` revocation + Redis session invalidation before returning `401`.
- **Concurrent OTP Replay Protection:** After constant-time HMAC verification, `otp_codes` is consumed with `updateMany({ where: { id, consumedAt: null }, data: { consumedAt: now } })` verifying `count === 1`.
- **Timing & Message Enumeration Resistance:**
  - `POST /auth/login` verifies candidate passwords against an ephemeral startup-generated dummy Argon2id hash when an email does not exist, returning the identical generic `401` message (`"Invalid email or password"`).
  - `POST /auth/forgot-password` and `POST /auth/resend-otp` always return generic `200 OK` confirmation messages regardless of account existence.
- **Brute-Force Lockout:** Consecutive login failures increment per-email and per-IP counters in Redis (`AUTH_LOGIN_MAX_FAILURES=5`, `AUTH_LOGIN_LOCKOUT_SEC=900`), temporarily locking sign-in with `429 Too Many Requests` and writing `auth.login_locked_out` to `audit_logs`.
- **Privilege Escalation Prevention:** Public DTOs strictly whitelist `role` to `['patient', 'doctor']`; `admin` role injection returns `400 Bad Request`, OAuth linking to `admin` accounts is blocked (`403`), and newly registered doctors always start at `verification_status = 'pending'`.

---

## 4. Sensitive Data Redaction & Security Audit Trail

- **Pino Log Redaction (`AppLoggerModule`):** Redacts `authorization`, `cookie`, `password`, `currentPassword`, `newPassword`, `confirmPassword`, `passwordHash`, `token`, `accessToken`, `refreshToken`, `resetToken`, `idToken`, `nonce`, `tokenHash`, `codeHash`, `otp`, `code`, and all medical profile fields.
- **Persistent Security Audit Events (`audit_logs`):** Records `auth.registered`, `auth.email_verified`, `auth.otp_failed`, `auth.otp_resent`, `auth.login_succeeded`, `auth.login_failed`, `auth.login_locked_out`, `auth.login_blocked_suspended`, `auth.token_refreshed`, `auth.refresh_token_reuse_detected`, `auth.password_reset_requested`, `auth.password_reset_otp_verified`, `auth.password_reset_completed`, `auth.password_changed`, `auth.logout`, `auth.logout_all`, `auth.session_revoked`, `auth.oauth_registered`, `auth.oauth_linked`, and `auth.oauth_login_succeeded`.
