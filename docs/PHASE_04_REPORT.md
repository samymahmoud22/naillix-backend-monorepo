# Phase 04 Implementation Report — Users & Permissions

**Tasks Completed:** `TASK-04.1` (`DONE`), `TASK-04.2` (`DONE`)  
**External OAuth Status Preserved:** `TASK-03.3` (`PENDING_CONFIGURATION` for live Google & Apple OAuth credentials)  
**Phase Status:** **COMPLETED & VALIDATED** (Stopped before Phase 05)

---

## 1. Implemented Functionality & Endpoints (`/api/v1/users`)

- **Reused `GET /api/v1/auth/me`** (extended `AuthUserResponseDto` with `phone` & `avatarUrl`) instead of duplicating current-user retrieval logic.
- **Implemented 6 `/api/v1/users` endpoints:**
  - `PATCH /api/v1/users/me` — Update `fullName`, `phone`, `locale`, `timezone` (rejects immutable/mass-assignment fields like `role`, `status`, `email`, `id`, `passwordHash` with `400`).
  - `PATCH /api/v1/users/me/avatar` — Validate & store avatar metadata via `IAvatarObjectStoragePort` (`DeferredAvatarStorageAdapter`, binary S3 upload deferred to Phase 05).
  - `PATCH /api/v1/users/me/preferences` — Update language (`en`, `ar`, `fr`) & valid IANA timezone.
  - `GET /api/v1/users/me/notification-preferences` — Read role-scoped notification preferences (`securityAndPaymentAlerts` always `true`).
  - `PUT /api/v1/users/me/notification-preferences` — Update role-permitted toggles with cross-role enforcement (`403`).
  - `DELETE /api/v1/users/me` — Password-confirmed account deletion (blocks active `pending`/`scheduled` consultations with `409`, soft-deletes & anonymizes PII, revokes all sessions/JWTs, preserves clinical/financial `RESTRICT` ledgers).
- **Extended RBAC & Ownership Architecture:**
  - `ActiveSubscriptionGuard` + `@RequireActiveSubscription()` (supports canceled-within-`currentPeriodEnd` grace period).
  - `AuthorizationPolicyService` (`PermissionAction`, `ROLE_PERMISSIONS_MATRIX`, `assertSelf`, `assertSelfOrAdmin`, `assertParticipant`).

---

## 2. Created & Modified Files

### Created Files
- `apps/api/src/common/decorators/active-subscription.decorator.ts`
- `apps/api/src/common/guards/active-subscription.guard.ts` & `active-subscription.guard.spec.ts`
- `apps/api/src/common/policies/authorization-policy.service.ts`, `authorization-policy.service.spec.ts`, `authorization-policy.module.ts`
- `apps/api/src/common/storage/avatar-storage.port.ts` & `avatar-storage.port.spec.ts`
- `apps/api/src/modules/users/dto/users.dto.ts`
- `apps/api/src/modules/users/{users.service.ts,users.controller.ts,users.module.ts}`
- `apps/api/test/users.e2e-spec.ts`
- `docs/{USERS_MODULE.md,RBAC_PERMISSIONS_MATRIX.md,PHASE_04_REPORT.md}`

### Modified Files
- `apps/api/src/app.module.ts` (registered `AuthorizationPolicyModule`, `UsersModule`, `ActiveSubscriptionGuard`)
- `apps/api/src/modules/auth/dto/auth.dto.ts` & `auth.service.ts` (added `phone` & `avatarUrl` to `GET /auth/me`)
- `apps/api/test/app.e2e-spec.ts` (added Swagger path checks for `/api/v1/users/*`)
- `docs/{IMPLEMENTATION_TASKS.md,API_ENDPOINTS.md,SECURITY_REQUIREMENTS.md,REQUIREMENTS_TRACEABILITY.md}`, `README.md`

---

## 3. Database Changes
- **Zero schema changes needed:** Reused `users`, `patient_profiles`, `doctor_profiles`, `notification_preferences`, `subscriptions`, `refresh_tokens`, `nail_scans`, `consultations`, and `audit_logs` from Phase 02.

---

## 4. Validation & Test Results (**56 / 56 Automated Tests Passing**)

| Gate | Command | Result |
| :--- | :--- | :--- |
| **Prisma Validate & Generate** | `npm run prisma:validate` / `prisma:generate` | **PASS** |
| **ESLint + Prettier** | `npm run lint` | **PASS** (0 errors, 0 warnings) |
| **TypeScript Strict Check** | `npm run typecheck` (`tsc --noEmit`) | **PASS** (0 errors) |
| **Production Build** | `npm run build` | **PASS** |
| **Unit Tests** | `npm test` | **PASS** (9 suites, **31/31 tests passed**) |
| **PostgreSQL Integration Tests** | `npm run test:int` | **PASS** (1 suite, **7/7 tests passed** on `naillix_test`) |
| **Supertest E2E Tests** | `npm run test:e2e` | **PASS** (3 suites, **17/17 tests passed** covering `app`, `auth`, and `users` on `naillix_test`) |
| **FastAPI Pytest Regression** | `pytest` (`apps/ai-service`) | **PASS** (**1/1 test passed**) |
| **Live Startup, Health & Swagger** | `/api/v1/health/live`, `/ready?verbose=true`, `/api/docs-json` | **PASS** (`database: up`, `redis: up`, `/api/v1/users/*` paths exposed) |

---

## 5. Manual Testing Instructions
1. Ensure Docker containers (`postgres`, `redis`, `mailpit`) are running and start the API (`npm run start:dev`).
2. Register, verify via Mailpit (`http://localhost:8025`), and sign in via Swagger (`http://localhost:3000/api/docs`).
3. Authorize with your `accessToken`, call `GET /api/v1/auth/me`, then test `PATCH /api/v1/users/me`, `PATCH /api/v1/users/me/preferences`, `PUT /api/v1/users/me/notification-preferences`, and `DELETE /api/v1/users/me`.

---

## 6. Remaining Blockers & Pending Requirements
- `TASK-03.3`: Live Google & Apple OAuth verification remains `PENDING_CONFIGURATION`.
- `PEND-08`: Legal retention/auto-purge window after account deletion remains `[PENDING]`; soft-deletion + PII anonymization safely preserves clinical/financial `RESTRICT` ledgers.
- Binary S3/MinIO upload & EXIF stripping (`TASK-05.1`) is deferred to Phase 05 behind `IAvatarObjectStoragePort`.

---

## 7. Completion Status
- **TASK-04.1:** `DONE`
- **TASK-04.2:** `DONE`
- **Phase 04 Overall:** **COMPLETED & VALIDATED**
