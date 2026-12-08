# Authentication & Session Lifecycle Flows — Naillix Backend

All authentication endpoints are mounted under `/api/v1/auth`.

---

## 1. Registration & Email OTP Verification

```mermaid
sequenceDiagram
    participant C as Client (Mobile / Web)
    participant API as NestJS AuthModule
    participant DB as PostgreSQL 16
    participant R as Redis 7
    participant M as Mailpit / SMTP

    C->>API: POST /api/v1/auth/register (role: patient | doctor)
    Note over API: Rejects role="admin" (400)<br/>Validates password strength & confirmation
    API->>DB: Transaction: Insert user (emailVerifiedAt=null),<br/>password_history, profile (doctor=pending),<br/>otp_codes (HMAC-SHA256), audit_logs
    API->>R: SET auth:otp:cooldown:email_verify:<email> (60s)
    API->>M: Send 6-digit OTP email (never returned in HTTP response)
    API-->>C: 201 Created (verificationRequired: true)

    C->>API: POST /api/v1/auth/verify-email (email, 6-digit code)
    API->>DB: Constant-time HMAC match & atomic single-use update (consumedAt=NOW())
    API->>DB: Set users.email_verified_at = NOW() + audit_logs
    API-->>C: 200 OK
```

- **Doctor Onboarding Safety:** Registering with `role: "doctor"` creates `doctor_profiles.verification_status = 'pending'`. Unverified doctors can sign in after email verification to complete onboarding, but `@RequireVerifiedDoctor()` blocks all clinical/patient endpoints with `403 Forbidden`.

---

## 2. Login, Refresh Token Rotation & Theft Detection

```mermaid
sequenceDiagram
    participant C as Client
    participant API as NestJS AuthModule
    participant R as Redis 7
    participant DB as PostgreSQL 16

    C->>API: POST /api/v1/auth/login (email, password, rememberMe)
    API->>R: Check brute-force counters (email & IP)
    API->>DB: Load user & verify Argon2id (or dummy hash if missing)
    Note over API: Blocks suspended (403) & unverified email (403)
    API->>DB: Create refresh_tokens row (SHA-256 hash, family_id, 7d/30d TTL)
    API-->>C: 200 OK { accessToken (15m, HS256), refreshToken }

    C->>API: POST /api/v1/auth/refresh (refreshToken_1)
    API->>DB: SELECT ... FROM refresh_tokens WHERE token_hash = H(rt1) FOR UPDATE
    alt Token valid & unused
        API->>DB: Create refreshToken_2 in same family_id;<br/>Mark rt1 revoked_at=NOW(), replaced_by_token_id=rt2.id
        API-->>C: 200 OK { accessToken_2, refreshToken_2 }
    else Token already rotated or revoked (Reuse / Theft Detected!)
        API->>DB: Revoke ENTIRE family_id + write critical audit_log (COMMITTED)
        API->>R: Blacklist all session IDs in compromised family
        API-->>C: 401 Unauthorized
    end
```

---

## 3. Password Reset & Password History Enforcement

1. **Request Code (`POST /api/v1/auth/forgot-password`):** Enforces Redis resend cooldown/hourly cap, generates single-use `password_reset` 6-digit OTP (10-min TTL), dispatches via SMTP/Mailpit, and returns an enumeration-safe `200 OK` message.
2. **Verify OTP (`POST /api/v1/auth/verify-reset-otp`):** Atomically consumes the 6-digit OTP and issues a short-lived single-use `resetToken` stored SHA-256 hashed in Redis (`10m` TTL, consumed via atomic `GETDEL`).
3. **Complete Reset (`POST /api/v1/auth/reset-password`):** Accepts `resetToken` (or `email` + `code` directly), verifies `newPassword` does not match the current hash or the last `PASSWORD_HISTORY_LIMIT` (default `5`) entries in `password_history`, updates `users.password_hash`, records the new hash in `password_history`, and **revokes all active user sessions across all devices**.

---

## 4. Google & Apple OAuth Account Linking Rules

- **Cryptographic Verification (`JwksOAuthVerifier`):** Validates RS256 signature against provider JWKS, `iss`, `aud`, `exp`, `sub`, `email_verified`, and optional OIDC `nonce` (raw or SHA-256 hashed).
- **Pending Credentials Behavior:** If `GOOGLE_CLIENT_ID` or `APPLE_SERVICE_ID` is not set in `.env`, the live endpoint returns `503 Service Unavailable` (`OAUTH_PROVIDER_PENDING_CONFIGURATION`).
- **Strict Linking Matrix:**
  1. Existing `(provider, provider_user_id)` match -> Authenticates linked user (if `active`).
  2. Matching `email` exists in `users`:
     - Provider `email_verified !== true` -> **Rejected (`403 Forbidden`)**.
     - Existing local user `email_verified_at IS NULL` -> **Rejected (`409 Conflict`)** (prevents pre-account hijacking via unverified local registration).
     - Existing user `role === 'admin'` -> **Rejected (`403 Forbidden`)**.
     - Role mismatch (`dto.role` differs from `existingUser.role`) -> **Rejected (`409 Conflict`)**.
     - Both local account and OAuth provider email are verified -> Links `oauth_accounts` record and signs user in.
  3. No matching user -> Requires explicit `role` (`patient` or `doctor`, never `admin`), creates verified user + pending/patient profile + `oauth_accounts` link.
