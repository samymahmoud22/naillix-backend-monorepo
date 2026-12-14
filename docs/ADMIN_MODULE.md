# Admin Module — HTTP API Contract (`/api/v1/admin`)

`AdminModule` (`apps/api/src/modules/admin/`) provides centralized, least-privilege platform administration, operational and financial analytics, granular role governance, secure invitations, account lifecycle controls, sanitized audit logs, bounded CSV exports, and restricted system health visibility.

## Global Security Invariants
- All routes (except `POST /api/v1/admin/invitations/accept`) require a valid JWT access token (`JwtAuthGuard`), `role = 'admin'` (`RolesGuard`), and the endpoint's `@RequireAdminPermissions(...)` evaluated live against PostgreSQL (`AdminPermissionsGuard`).
- All `/api/v1/admin/*` responses set `Cache-Control: private, no-store`.
- Reuses existing domain controllers without duplication: `/admin/doctors*` (Phase 06), `/admin/payments*` (Phase 11), `/admin/plans*` (Phase 12), `/admin/settlements*` (Phase 13), now also protected by `@RequireAdminPermissions(...)`.

## New Phase 15 Controllers
- **`AdminDashboardController`** (`/api/v1/admin/dashboard`): `GET /`, `GET /financial`
- **`AdminRolesController`** (`/api/v1/admin`): `GET /roles`, `GET /roles/me`, `POST /roles/assign`, `POST /roles/revoke`, `GET /roles/history`, `POST /invitations`, `GET /invitations`, `POST /invitations/:id/revoke`, `POST /invitations/accept` (`@Public()`, rate-limited)
- **`AdminUsersController`** (`/api/v1/admin`): `GET /patients`, `GET /patients/:id`, `POST /accounts/:id/suspend`, `POST /accounts/:id/reactivate`, `GET /accounts/:id/status-history`
- **`AdminOperationsController`** (`/api/v1/admin`): `GET /appointments`, `GET /consultations/:id`, `GET /scans`, `GET /subscriptions`, `GET /system/health`, `GET /jobs`
- **`AdminAuditController`** (`/api/v1/admin`): `GET /audit-logs`, `GET /audit-logs/:id`, `GET /exports/payments.csv`, `GET /exports/patients.csv`
