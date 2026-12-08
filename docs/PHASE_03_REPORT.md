# Phase 03 Implementation Report — Authentication & Authorization

**Tasks Completed:** `TASK-03.1` (`DONE`), `TASK-03.2` (`DONE`)  
**Blocked / External Credential Task:** `TASK-03.3` (`PENDING_CONFIGURATION` — live Google & Apple OAuth credentials not yet provisioned)  
**Phase Status:** **COMPLETED & VALIDATED** (Stopped before Phase 04)

---

## 1. Implemented Endpoints (`/api/v1/auth`)

| Method | Endpoint | Access | Purpose |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/v1/auth/register` | `@Public()` | Register `patient` or `doctor` (blocks `admin`), hash password with Argon2id, dispatch 6-digit email OTP |
| `POST` | `/api/v1/auth/verify-email` | `@Public()` | Validate & atomically consume single-use 6-digit `email_verify` OTP |
| `POST` | `/api/v1/auth/resend-otp` | `@Public()` | Resend `email_verify` or `password_reset` OTP with Redis cooldown & hourly caps |
| `POST` | `/api/v1/auth/login` | `@Public()` | Email + password login with enumeration resistance, brute-force lockout, and `rememberMe` |
| `POST` | `/api/v1/auth/refresh` | `@Public()` | Transaction-safe single-use refresh token rotation (`FOR UPDATE`) + reuse family invalidation |
| `POST` | `/api/v1/auth/forgot-password` | `@Public()` | Send 6-digit `password_reset` OTP (enumeration-safe `200 OK`) |
| `POST` | `/api/v1/auth/verify-reset-otp` | `@Public()` | Exchange valid 6-digit reset OTP for a 10-min single-use `resetToken` |
| `POST` | `/api/v1/auth/reset-password` | `@Public()` | Reset password via `resetToken` (or `email` + `code`), enforcing `password_history` & revoking all sessions |
| `POST` | `/api/v1/auth/oauth/google` | `@Public()` | Google OIDC RS256 ID token login/registration (`503 PENDING_CONFIGURATION` when `GOOGLE_CLIENT_ID` unset) |
| `POST` | `/api/v1/auth/oauth/apple` | `@Public()` | Apple Sign In RS256 ID token login/registration (`503 PENDING_CONFIGURATION` when `APPLE_SERVICE_ID` unset) |
| `POST` | `/api/v1/auth/change-password` | Bearer JWT | Verify `currentPassword`, enforce `password_history`, update Argon2id hash, revoke active sessions |
| `POST` | `/api/v1/auth/logout` | Bearer JWT | Revoke current session & blacklist current JWT `jti` in Redis |
| `POST` | `/api/v1/auth/logout-all` | Bearer JWT | Revoke all active sessions & access tokens across all devices |
| `GET` | `/api/v1/auth/me` | Bearer JWT | Retrieve authenticated user safe profile & doctor verification status |
| `GET` | `/api/v1/auth/sessions` | Bearer JWT | List active non-expired sessions across devices |
| `DELETE` | `/api/v1/auth/sessions/:sessionId` | Bearer JWT | Revoke a specific active session immediately |

---

## 2. Created & Modified Files

### Created Files
- **Shared Infrastructure & Guards (`apps/api/src/common/`):**
  - `redis/redis.service.ts` & `redis/redis.module.ts` — `ioredis` client, health probe, atomic Lua rate-limit counter, `GETDEL` single-use token store, and `TEST_REDIS_URL` test isolation.
  - `mail/mail.module.ts` — `MailService` (`nodemailer` SMTP transport targeting Mailpit locally with zero OTP logging).
  - `interfaces/authenticated-user.interface.ts` — Minimal `AccessTokenJwtPayload` & `AuthenticatedUser`.
  - `decorators/{public.decorator.ts,roles.decorator.ts,verified-doctor.decorator.ts,current-user.decorator.ts,auth-rate-limit.decorator.ts}`.
  - `guards/{auth-rate-limit.guard.ts,jwt-auth.guard.ts,roles.guard.ts,verified-doctor.guard.ts}`.
- **Authentication Module (`apps/api/src/modules/auth/`):**
  - `dto/auth.dto.ts` — Full `class-validator` + Swagger Request/Response DTOs.
  - `password.service.ts` & `password.service.spec.ts` — Argon2id hashing, dummy-hash timing equalization, password policy & `password_history` enforcement.
  - `otp.service.ts` — CSPRNG 6-digit OTPs, keyed HMAC-SHA256 storage, `timingSafeEqual` verification, atomic single-use consumption, Redis cooldown/hourly caps, and single-use `resetToken` issuance.
  - `token-session.service.ts` — Minimal HS256 JWT minting, SHA-256 refresh token hashing, `SELECT ... FOR UPDATE` rotation, stolen token reuse family invalidation, and Redis `jti`/`sid` revocation.
  - `providers/oauth-verifier.interface.ts`, `providers/jwks-oauth.verifier.ts`, `providers/jwks-oauth.verifier.spec.ts` — RS256 JWKS cryptographic OIDC verifier (`iss`, `aud`, `exp`, `sub`, `email_verified`, `nonce`).
  - `auth.service.ts`, `auth.controller.ts`, `auth.module.ts`.
- **Tests & Documentation:**
  - `apps/api/test/auth.e2e-spec.ts` — End-to-end Supertest suite across isolated `naillix_test` PostgreSQL 16 + Redis DB 1 + live Mailpit HTTP API.
  - `docs/AUTHENTICATION_FLOW.md`, `docs/AUTHENTICATION_SECURITY.md`, `docs/PHASE_03_REPORT.md`.

### Modified Files
- `apps/api/package.json` & `package-lock.json`
- `apps/api/src/app.module.ts` — Registered `RedisModule`, `MailModule`, `AuthModule`, and global 4-layer `APP_GUARD` pipeline.
- `apps/api/src/common/config/env.validation.ts` & `.env.example` — Added configurable JWT, Argon2id, password policy, OTP, rate-limit, SMTP, OAuth JWKS, and `TEST_DATABASE_URL` / `TEST_REDIS_URL` settings.
- `apps/api/src/common/logger/logger.module.ts` — Expanded PII/token/OTP redaction paths.
- `apps/api/src/common/prisma/prisma.service.ts` — Automatic `TEST_DATABASE_URL` routing in Jest test runtime so `naillix_dev` is never modified by tests.
- `apps/api/src/modules/health/*` & `apps/api/test/app.e2e-spec.ts` — Marked health endpoints `@Public()` and wired live Redis readiness probe alongside PostgreSQL.
- `docs/API_ENDPOINTS.md`, `docs/ENVIRONMENT_VARIABLES.md`, `docs/IMPLEMENTATION_TASKS.md`, `README.md`.

---

## 3. Installed Dependencies
- `@nestjs/jwt` (`^11.0.0`)
- `argon2` (`^0.41.1`)
- `ioredis` (`^5.6.0`)
- `nodemailer` (`^6.10.0`) & `@types/nodemailer` (`^6.4.17`)

*(Note: RS256 JWKS OAuth signature verification was implemented using Node 22/24's built-in `node:crypto` `createPublicKey({ format: 'jwk' })` + `verify('RSA-SHA256')` to avoid external ESM supply-chain bloat.)*

---

## 4. Security Mechanisms & Database Usage
- **Zero Duplicate Tables:** Reused Phase 02's `users`, `oauth_accounts`, `otp_codes`, `refresh_tokens`, `password_history`, `patient_profiles`, `doctor_profiles`, `notification_preferences`, and `audit_logs` with zero schema drift.
- **Isolated Test Infrastructure:** Provisioned `naillix_test` in PostgreSQL 16 and Redis DB `1` (`TEST_DATABASE_URL`, `TEST_REDIS_URL`). E2E assertions verify `naillix_dev` user count before and after the entire suite remains 100% unchanged.
- **Key Controls:** Deny-by-default global `JwtAuthGuard`; Argon2id (`64 MiB` default); minimal JWT claims (`sub`, `role`, `sid`, `jti`); `FOR UPDATE` row-locked refresh rotation committing full `family_id` revocation upon reuse; sub-second millisecond-accurate session invalidation on password change/reset; verified-only OAuth linking; and persistent `audit_logs` for 19 security event types.

---

## 5. Validation & Automated Test Results

| Validation Gate | Command | Result |
| :--- | :--- | :--- |
| **Prisma Validate & Generate** | `npm run prisma:validate` / `prisma:generate` | **PASS** |
| **ESLint + Prettier** | `npm run lint` | **PASS** (0 errors, 0 warnings) |
| **TypeScript Strict Mode** | `npm run typecheck` (`tsc --noEmit`) | **PASS** (0 errors) |
| **Production Build** | `npm run build` | **PASS** |
| **Unit Tests** | `npm test` | **PASS** (6 suites, **23/23 tests passed**) |
| **PostgreSQL Integration Tests** | `npm run test:int` | **PASS** (1 suite, **7/7 tests passed** on isolated `naillix_test`) |
| **Supertest E2E Suite (App + Auth + Mailpit)** | `npm run test:e2e` | **PASS** (2 suites, **12/12 tests passed** covering all 29 auth/RBAC scenarios) |
| **FastAPI Pytest Regression** | `pytest` (`apps/ai-service`) | **PASS** (**1/1 test passed**) |
| **Live Server, Health & Swagger Verification** | `GET /api/v1/health/live`, `/ready?verbose=true`, `/api/docs` | **PASS** (`database: "up"`, `redis: "up"`, 16 `/api/v1/auth/*` Swagger routes) |

**Total Automated Tests Passing:** **43 / 43**.

---

## 6. External Provider Status, Blockers & Pending Decisions
- **Google OAuth & Apple Sign In (`PENDING_CONFIGURATION` / `TASK-03.3`):** Cryptographic RS256 JWKS verification, nonce checking, and account linking are implemented and unit/E2E tested with RSA-2048 signed test tokens and DI mocks. Live provider smoke testing awaits real `GOOGLE_CLIENT_ID` and `APPLE_SERVICE_ID` credentials (`Apple Developer Program` account).
- **Pending Business Decisions Preserved (`[PENDING]`):** Password policy parameters (`PASSWORD_MIN_LENGTH`, `PASSWORD_HISTORY_LIMIT`, Argon2id costs) and OTP limits are environment-configurable rather than hardcoded; Phase 04+ retention/monetization decisions (`PEND-01`..`PEND-08`) remain untouched.

---

## 7. Manual Testing Instructions (Local Docker + Mailpit)

1. Ensure infrastructure containers are running:
   ```powershell
   docker compose up -d postgres redis mailpit
   npm run start:dev
   ```
2. Open Swagger UI at `http://localhost:3000/api/docs` and Mailpit Web UI at `http://localhost:8025`.
3. Call `POST /api/v1/auth/register` with a synthetic `@naillix.test` email and `role: "patient"` or `"doctor"`.
4. Open `http://localhost:8025`, view the delivered verification email, copy the 6-digit code, and submit it to `POST /api/v1/auth/verify-email`.
5. Call `POST /api/v1/auth/login` -> copy `accessToken`, click **Authorize** (`jwt-access`) in Swagger UI, and test `GET /api/v1/auth/me`, `GET /api/v1/auth/sessions`, `POST /api/v1/auth/refresh`, and `POST /api/v1/auth/logout`.
