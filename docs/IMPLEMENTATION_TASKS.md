# Implementation Tasks — Naillix Backend (18 Phases)

> **Execution Rule:** Implement **one phase at a time**, run required tests, fix all errors, and create a Git commit before starting the next phase.  
> **Unresolved Items:** Marked `[PENDING]` — use configurable DB/env settings rather than hardcoded assumptions.

---

### Phase 01 — Project Initialization
- **TASK-01.1:** Initialize NestJS + TypeScript project (`apps/api`), ESLint, Prettier, `ConfigModule` (env validation), Pino logger with PII redaction, global `/api/v1` URI versioning, global `HttpExceptionFilter`, and Swagger setup.
  - **Deps:** None | **Files:** `apps/api/package.json`, `apps/api/src/main.ts`, `apps/api/src/app.module.ts`, `apps/api/src/common/config/*`, `apps/api/src/common/filters/*`
  - **Acceptance:** Server boots, `/api/v1/health/live` returns `200`, Swagger renders at `/api/docs`. | **Tests:** App bootstrap smoke test. | **Status:** `DONE`
- **TASK-01.2:** Create `docker-compose.yml` (PostgreSQL 16, Redis 7, MinIO, Mailpit) and `apps/ai-service` FastAPI skeleton with `/health`.
  - **Deps:** None | **Files:** `docker-compose.yml`, `apps/ai-service/app/main.py`, `apps/ai-service/Dockerfile`, `.env.example`
  - **Acceptance:** `docker compose up` starts all services cleanly. | **Tests:** FastAPI `/health` pytest. | **Status:** `DONE`

### Phase 02 — Database & Prisma
- **TASK-02.1:** Author `prisma/schema.prisma` for all 27 domain models (`users`, `oauth_accounts`, `otp_codes`, `refresh_tokens`, `password_history`, `patient_profiles`, `doctor_profiles`, `doctor_documents`, `doctor_availability`, `nail_scans`, `scan_images`, `scan_reviews`, `consultations`, `consultation_notes`, `consultation_ratings`, `conversations`, `messages`, `notifications`, `notification_preferences`, `plans`, `payment_methods`, `subscriptions`, `payments`, `invoices`, `settlements`, `settlement_items`, `audit_logs`).
  - **Deps:** TASK-01.1, TASK-01.2 | **Files:** `apps/api/prisma/schema.prisma`, `apps/api/src/common/prisma/prisma.service.ts`, `apps/api/src/common/prisma/prisma.module.ts`
  - **Acceptance:** `prisma validate` and initial migration succeed. | **Tests:** Schema validation check. | **Status:** `DONE`
- **TASK-02.2:** Add custom SQL migration for `uq_doctor_active_slot` partial unique index and `CHECK` constraints + synthetic `seed.ts` (configurable `plans` `[PENDING PEND-02]`).
  - **Deps:** TASK-02.1 | **Files:** `apps/api/prisma/migrations/*`, `apps/api/prisma/seed.ts`, `apps/api/test/database.int-spec.ts`
  - **Acceptance:** Double-booking same slot fails at DB level with `23505`; seed creates synthetic data without real PII. | **Tests:** Migration + constraint + concurrency integration tests. | **Status:** `DONE`

### Phase 03 — Authentication
- **TASK-03.1:** Implement Email/Password Register, Email 6-digit OTP verify/resend (Mailpit SMTP), Login (`rememberMe`), Argon2id hashing, `password_history`, Redis brute-force/rate limiting, and deny-by-default RBAC guards (`JwtAuthGuard`, `RolesGuard`, `VerifiedDoctorGuard`).
  - **Deps:** TASK-02.1 | **Files:** `apps/api/src/modules/auth/*`, `apps/api/src/common/guards/*`, `apps/api/src/common/decorators/*`, `apps/api/src/common/redis/*`, `apps/api/src/common/mail/*`
  - **Acceptance:** Full register -> OTP -> login flow works; wrong password/expired OTP return clean `401`/`400`; admin/verified-doctor escalation blocked. | **Tests:** Unit + Auth E2E tests on isolated `naillix_test` DB. | **Status:** `DONE`
- **TASK-03.2:** Implement transaction-safe Refresh Token Rotation with reuse detection & family invalidation, Forgot/Verify-Reset-OTP/Reset/Change Password, Session Management (`me`, `sessions`, `logout`, `logout-all`), and RS256 JWKS OAuth verifier architecture for Google & Apple.
  - **Deps:** TASK-03.1 | **Files:** `apps/api/src/modules/auth/token-session.service.ts`, `apps/api/src/modules/auth/providers/*`, `apps/api/test/auth.e2e-spec.ts`
  - **Acceptance:** Reusing a rotated token revokes token family; password reuse rejected; RS256 JWKS unit & DI-mocked E2E OAuth tests pass. | **Tests:** Refresh reuse/concurrency + OAuth unit & E2E tests. | **Status:** `DONE`
- **TASK-03.3:** Execute live end-to-end Google OAuth and Apple Sign In verification once real OAuth client/service credentials (`GOOGLE_CLIENT_ID`, `APPLE_SERVICE_ID`, `APPLE_TEAM_ID`) are provisioned.
  - **Deps:** TASK-03.2 | **Files:** `.env` (runtime credentials only)
  - **Acceptance:** Real Google & Apple issued ID tokens verified against live provider JWKS. | **Tests:** Live OAuth smoke check. | **Status:** `PENDING_CONFIGURATION`

### Phase 04 — Users & Permissions
- **TASK-04.1:** Implement `ActiveSubscriptionGuard` (`@RequireActiveSubscription()`), `AuthorizationPolicyService` (RBAC capability matrix + anti-IDOR/BOLA `assertSelf`/`assertSelfOrAdmin`/`assertParticipant`), `IAvatarObjectStoragePort` interface, and `UsersModule` (`/users/me`, `/users/me/avatar`, `/users/me/preferences`, `/users/me/notification-preferences`).
  - **Deps:** TASK-03.2 | **Files:** `apps/api/src/common/guards/*`, `apps/api/src/common/decorators/*`, `apps/api/src/common/policies/*`, `apps/api/src/common/storage/avatar-storage.port.ts`, `apps/api/src/modules/users/*`
  - **Acceptance:** Cross-role & cross-user unauthorized calls return `403 Forbidden`; mass-assignment attempts return `400 Bad Request`. | **Tests:** RBAC unit + Users E2E tests on `naillix_test`. | **Status:** `DONE`
- **TASK-04.2:** Implement `DELETE /users/me` (requires `currentPassword` or `"DELETE"` for passwordless OAuth, blocks active pending/scheduled consultations, revokes all sessions/tokens, soft-deletes & anonymizes PII while preserving `RESTRICT` clinical/financial ledger rows `[PENDING PEND-08]`).
  - **Deps:** TASK-04.1 | **Files:** `apps/api/src/modules/users/users.service.ts`, `apps/api/test/users.e2e-spec.ts`
  - **Acceptance:** Deleted account cannot log in or refresh; financial/clinical FK integrity remains intact. | **Tests:** Account deletion E2E integration tests. | **Status:** `DONE`
- **TASK-04.3 (Security Follow-Up):** Enforce recent OAuth re-authentication (e.g., fresh ID token / short-lived step-up challenge) before passwordless OAuth account deletion (`DELETE /users/me`), replacing standalone `"DELETE"` confirmation text.
  - **Deps:** TASK-04.2 | **Files:** `apps/api/src/modules/users/users.service.ts`, `apps/api/src/modules/users/dto/users.dto.ts`
  - **Acceptance:** OAuth-only deletion requires recent verified re-authentication rather than typed `"DELETE"` alone (`[SECURITY_NOTE]` from Phase 04 review). | **Status:** `TODO`

### Phase 05 — Patients & Doctors
- **TASK-05.1:** Implement S3/MinIO private `StorageModule` + magic-byte inspection + `sharp` EXIF/GPS stripper + short-lived pre-signed URL generator (300s default TTL) + `S3AvatarStorageAdapter` + `TEST_S3_BUCKET` isolation.
  - **Deps:** TASK-01.2 | **Files:** `apps/api/src/common/storage/storage.service.ts`, `apps/api/src/common/storage/storage.module.ts`, `apps/api/src/common/storage/avatar-storage.port.ts`, `apps/api/test/storage.int-spec.ts`
  - **Acceptance:** Uploaded synthetic images have EXIF stripped, direct unauthenticated MinIO GET returns `403`, presigned GET returns `200`, expired URLs return `403`, and cross-user keys return `403`. | **Tests:** Storage & EXIF stripping unit (`storage.service.spec.ts`, `avatar-storage.port.spec.ts`) & MinIO integration tests (`storage.int-spec.ts`). | **Status:** `DONE`
- **TASK-05.2:** Implement `PatientsModule` (`/patients/me`, `/patients/me/avatar`) and `DoctorsModule` (`/doctors/me`, `/doctors/me/avatar`, `/doctors/me/availability`, plus authenticated directory `GET /doctors` and `GET /doctors/:id`).
  - **Deps:** TASK-04.1, TASK-05.1 | **Files:** `apps/api/src/modules/patients/*`, `apps/api/src/modules/doctors/*`, `apps/api/test/patients-doctors.e2e-spec.ts`
  - **Acceptance:** Directory returns only verified, active, email-verified `Naillix Pro`-subscribed doctors with zero private PII/license/IBAN leaks; overlapping availability rejected (`OVERLAPPING_AVAILABILITY`). | **Tests:** `doctors.service.spec.ts` unit tests + `patients-doctors.e2e-spec.ts` E2E suite. | **Status:** `DONE`

### Phase 06 — Doctor Verification
- **TASK-06.1:** Implement `DoctorVerificationModule` (`GET/POST /doctors/me/verification*`, `GET/POST /doctors/me/documents*`, `GET /admin/doctors`, `GET /admin/doctors/:id`, `POST /admin/doctors/:id/verify`, `GET /admin/doctors/:id/verification-history`, `GET /admin/doctors/:id/documents/:documentId/download`) covering `medical_license`, `national_id`, and `specialty_certificate` with PDF/image magic-byte & structure checks, attachment-disposition presigned URLs, `IMalwareScannerPort` boundary, optimistic concurrency locking (`verificationVersion`), audit logging, and Mailpit notification hooks.
  - **Deps:** TASK-05.1, TASK-05.2 | **Files:** `apps/api/src/modules/verification/*`, `apps/api/src/common/storage/malware-scanner.port.ts`, `apps/api/test/verification.e2e-spec.ts`
  - **Acceptance:** Invalid MIME types/magic bytes/active-JS PDFs rejected (`400`); docs stored privately; concurrent admin reviews yield 1 `200` + 1 `409`; verification revocation removes directory & guard access immediately; E2E suites repeatable back-to-back via `clearTestRateLimitKeys`. | **Tests:** `verification-state.policy.spec.ts`, `storage.service.spec.ts`, `storage.int-spec.ts`, `verification.e2e-spec.ts`. | **Status:** `DONE`

### Phase 07 — AI Scanning
- **TASK-07.1:** Implement Python FastAPI quality gating and inference with release metadata, screening scores and a medical disclaimer. Clinical interpretation remains under PEND-07.
  - **Deps:** TASK-01.2 | **Files:** `apps/ai-service/app/quality_gate.py`, `apps/ai-service/app/inference.py`, `apps/ai-service/app/schemas.py`
  - **Status** — Real border95 adapter and technical quality gate implemented. PEND-07 remains open for calibrated capture quality, uncertainty and clinical interpretation. See [model integration](AI_MODEL_INTEGRATION.md).
- **TASK-07.2:** Implement NestJS `/scans` endpoints (multi-photo `[PENDING PEND-03]`, symptoms, genetic flag, history filters, entitlement check `[PENDING PEND-01]`, PDF export) and `/doctors/me/scans/*` (pending queue, clinical review, 5-reason photo retake request) + `/scans/:id/reviews`.
  - **Deps:** TASK-05.1, TASK-07.1 | **Files:** `apps/api/src/modules/scans/*`, `apps/api/test/scan-reviews.e2e-spec.ts`
  - **Status:** `DONE` (Phase 18 closed the standalone doctor scan review & photo retake gap with verified+Pro clinical scope, AI immutability, documented Figma retake tags, review history, notifications, and 8 new unit/E2E tests. PEND-01 and PEND-03 remain product decisions.)

### Phase 08 — Appointments
- **TASK-08.1:** Implement `/consultations` booking (`video`, `chat`, `clinic`) with atomic slot hold, 15-min BullMQ hold-expiry job, zero-fee `/reschedule` (`409 Conflict` on collision), and `/cancel` (2h policy `[PENDING PEND-06]`).
  - **Deps:** TASK-05.2, TASK-02.2 | **Files:** `apps/api/src/modules/appointments/*`
  - **Phase 08 status** — Clinic/video booking, hold expiry, participant cancellation and zero-fee rescheduling implemented and tested. Competing moves return one success and one 409. Chat, verified payment confirmation and PEND-06 refund decisions remain open. See the [Phase 08 report](PHASE_08_REPORT.md).

### Phase 09 — Consultations
- **TASK-09.1:** Implement doctor `/accept`, `/decline`, `/notes` (impression + follow-up + notes), patient `/rating` (updates `rating_avg`), and `/video-token` (`[PENDING PEND-04]` LiveKit/Agora).
  - **Deps:** TASK-08.1 | **Files:** `apps/api/src/modules/consultations/*`
  - **Phase 09 status** — Clinic and video care, immutable final notes, atomic ratings, single-use admission and real two-participant local media verified. PEND-04 remains open for production. Standalone scan-review writes remain with TASK-07.2. See the [Phase 09 report](PHASE_09_REPORT.md).

### Phase 10 — Chat & WebSockets
- **TASK-10.1:** Implement REST `/conversations*` + Socket.IO gateway with Redis adapter, JWT handshake, room membership guard, image attachments, read receipts, and presence.
  - **Deps:** TASK-04.1, TASK-05.1 | **Files:** `apps/api/src/modules/chat/*`
  - **Acceptance:** Non-participants cannot join room; messages persist and broadcast in real time. | **Tests:** WebSocket E2E tests. | **Status:** `DONE` (local core)
  - **Phase 10 scope** — Authenticated pair messaging, private images, presence, durable receipts, idempotency and reconnect recovery. See the [Phase 10 report](PHASE_10_REPORT.md) for verification and outstanding product decisions.

### Phase 11 — Payments (Paymob)
- **TASK-11.1:** Implement Paymob Checkout (`bank_card`, `mobile_wallet`, `aman`/`masary`/`valu`), HMAC-SHA512 webhook verification, idempotency (`provider_txn_id`), `GET /payments/:ref`, and `billing/invoices`.
  - **Deps:** TASK-08.1 | **Files:** `apps/api/src/modules/payments/*`, `apps/api/src/modules/billing/*`
  - **Acceptance:** Tampered HMAC returns `401/403`; duplicate webhook does not double-credit. | **Tests:** HMAC and database-backed idempotency. | **Status:** Core implemented. Merchant acceptance `PENDING_CONFIGURATION`. See [Phase 11 report](PHASE_11_REPORT.md).

### Phase 12 — Subscriptions
- **TASK-12.1:** Implement `/plans`, `/subscriptions/me`, `/subscriptions/cancel` (retains access until `current_period_end`), `PUT /subscriptions/me/payment-method`, and daily expiry BullMQ job.
  - **Deps:** TASK-11.1 | **Files:** `apps/api/src/modules/subscriptions/*`
  - **Acceptance:** Canceled subscription remains active until `current_period_end`, then expires cleanly. | **Tests:** Subscription lifecycle tests. | **Status:** Core implemented. Merchant verification `PENDING_CONFIGURATION`, commercial approval pending. [Phase 12 report](PHASE_12_REPORT.md).

### Phase 13 — Doctor Settlements
- **TASK-13.1:** Implement `/doctors/me/earnings`, `/doctors/me/payments`, and weekly Tuesday settlement batch + Wednesday retry job (`[PENDING PEND-05]` bank payout rail).
  - **Deps:** TASK-09.1, TASK-11.1 | **Files:** `apps/api/src/modules/settlements/*`
  - **Acceptance:** Completed paid consultations aggregate accurately with zero double-counting. | **Tests:** Unit, PostgreSQL, BullMQ and E2E coverage. | **Status:** Core implemented locally. Commission `PENDING_BUSINESS_APPROVAL`, cutoff pending and PEND-05 `PENDING_PROVIDER_CONFIGURATION`. [Report](PHASE_13_REPORT.md).

### Phase 14 — Notifications
- **TASK-14.1:** Implement `/notifications`, `/notifications/preferences` (enforcing security/payment notices ON), FCM push worker, transactional email worker, and 15-min appointment reminder job.
  - **Deps:** TASK-04.1 | **Files:** `apps/api/src/modules/notifications/*`
  - **Acceptance:** Disabled optional channels are skipped; security/payment alerts always dispatch. | **Tests:** Unit, integration, E2E, and two-process Redis Socket.IO suites. | **Status:** `DONE` (core implemented locally; live FCM `PENDING_CONFIGURATION`; reminder lead times disabled by default pending product approval). See [Phase 14 report](PHASE_14_REPORT.md).

### Phase 15 — Admin APIs
- **TASK-15.1:** Implement `/admin/dashboard`, `/admin/payments*`, `POST /admin/payments/:id/refund`, `/admin/settlements*`, `/admin/doctors*` (invite, verify approve/request_changes/reject, suspend), `/admin/patients/:id`, and `PATCH /admin/accounts/:id` with `AuditLogInterceptor`.
  - **Deps:** TASK-06.1, TASK-11.1, TASK-13.1 | **Files:** `apps/api/src/modules/admin/*`
  - **Acceptance:** Every admin mutation creates an `audit_logs` record; granular RBAC enforces least privilege; CSV export & Paymob refund execute cleanly. | **Tests:** Unit, integration, E2E, live workflow, and synthetic performance tests. | **Status:** `DONE` (core implemented locally; admin MFA & external providers remain production blockers). See [Phase 15 report](PHASE_15_REPORT.md) and [Production Release Blockers](PRODUCTION_RELEASE_BLOCKERS.md).

### Phase 16 — Security Hardening
- **TASK-16.1:** Add Redis rate limiting on auth/scan/checkout routes, Helmet headers, strict CORS, magic-byte file verification, Admin TOTP MFA, OAuth recent reauthentication (`TASK-04.3`), ClamAV malware scanner adapter, and `audit_logs` coverage check.
  - **Deps:** Phases 03–15 | **Files:** `apps/api/src/app.setup.ts`, `apps/api/src/modules/admin/admin-mfa.*`, `apps/api/src/common/storage/malware-scanner.port.ts`, `apps/api/src/modules/users/users.service.ts`
  - **Acceptance:** Brute-force auth attempts throttled (`429`); Helmet & 256kb JSON limit (`413`) active; Admin MFA + recovery codes + step-up guard verified; OAuth deletion requires verified recent re-auth; EICAR rejected; zero PII in logs. | **Tests:** Unit, integration, E2E security hardening, and secret hygiene scan. | **Status:** `DONE` (core hardening verified locally; external providers, ClamAV daemon deployment, and clinical/business approvals remain tracked in [Production Release Blockers](PRODUCTION_RELEASE_BLOCKERS.md)). See [Phase 16 report](PHASE_16_REPORT.md).

### Phase 17 — Testing
- **TASK-17.1:** Complete full-journey E2E suite across Patient, Doctor, and Admin roles using synthetic fixtures; verify concurrency, performance, backup/restore, OpenAPI contract, and release readiness matrix.
  - **Deps:** Phase 16 | **Files:** `apps/api/test/*.e2e-spec.ts`, `apps/api/test/concurrency-and-reliability.int-spec.ts`, `scripts/verify-phase17-performance-and-backup.cjs`, `docs/openapi-v1.json`
  - **Acceptance:** All unit, integration, E2E (x2 consecutive), FastAPI pytest, concurrency, HTTP/Socket.IO load, and backup/restore parity checks pass. | **Tests:** 341 distinct passing automated tests + local performance & restore scripts. | **Status:** `DONE` (local validation complete; unavailable host security scanners & long-duration soak/CI coverage deferred to Phase 18 CI). See [Phase 17 report](PHASE_17_REPORT.md) and [Release Validation Matrix](RELEASE_VALIDATION_MATRIX.md).

### Phase 18 — Deployment
- **TASK-18.1:** Configure multi-stage `Dockerfile`s, `docker-compose.prod.yml`, Nginx TLS/WSS proxy, least-privilege Postgres SQL, backup/restore scripts, GitHub Actions (`ci.yml`, `security.yml`, `cd.yml`), OpenAPI/Postman handover artifacts, and final release readiness audit.
  - **Deps:** Phase 17 | **Files:** `.github/workflows/*`, `docker-compose.prod.yml`, `infra/nginx/nginx.conf`, `infra/postgres/init-roles.sql`, `scripts/backup-postgres.sh`, `scripts/restore-postgres.sh`, `.env.production.example`, `docs/PHASE_18_REPORT.md`, `docs/FINAL_BACKEND_REPORT.md`
  - **Acceptance:** `docker-compose.prod.yml` validates (`exit 0`), `TASK-07.2` closed, V8 coverage measured, 349/349 automated tests pass (2x consecutive E2E), live OpenAPI (146 paths / 162 operations) & Postman exported. | **Tests:** 349 passing tests + 2-process Redis WS + compose validation. | **Status:** `DONE` (local & staging-ready; CI execution on GitHub & external production credentials tracked in [Production Release Blockers](PRODUCTION_RELEASE_BLOCKERS.md))
