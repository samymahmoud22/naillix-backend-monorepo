# Naillix — Admin Web Frontend Handover Guide

## 1. Authentication & Mandatory TOTP MFA

- Admins authenticate via `POST /api/v1/auth/login` with role `admin`.
- In production (`ADMIN_MFA_REQUIRED=true`), admins **must** enroll (`POST /api/v1/admin/mfa/enroll` + `POST /api/v1/admin/mfa/confirm`) and verify TOTP (`POST /api/v1/admin/mfa/verify`) or recovery code (`POST /api/v1/admin/mfa/recovery`).
- Sensitive administrative mutations (role edits, doctor suspensions, refunds, settlement approvals, exports) enforce recent MFA step-up via `RecentMfaGuard`.

## 2. Granular RBAC (8 Roles / 26 Permissions)

- Inspect current admin permissions via `GET /api/v1/admin/roles` and `GET /api/v1/admin/permissions`.
- Never hardcode role names in UI guards; gate UI actions on the permission strings returned by the backend (see `docs/ADMIN_PERMISSIONS_MATRIX.md`).

## 3. Admin Portal Modules

- **Dashboard & Analytics:** `GET /api/v1/admin/dashboard`, `GET /api/v1/admin/system/health`, `GET /api/v1/admin/jobs`.
- **Doctor Verification:** `GET /api/v1/admin/doctors`, `GET /api/v1/admin/doctors/:id`, `GET /api/v1/admin/doctors/:id/documents/:documentId/download` (audited short-lived URL), `POST /api/v1/admin/doctors/:id/verify` (`approve`, `request_changes`, `reject`), `POST /api/v1/admin/doctors/invite`, `POST /api/v1/admin/doctors/:id/suspend`.
- **Payments, Refunds & Settlements:** `GET /api/v1/admin/payments`, `GET /api/v1/admin/exports/payments.csv`, `POST /api/v1/admin/payments/:id/refund`, `GET /api/v1/admin/settlements`, `POST /api/v1/admin/settlements/:id/approve`, `POST /api/v1/admin/settlements/:id/payout` (external rail disabled until `PENDING_PROVIDER_CONFIGURATION` is resolved).
- **Audit Logs:** `GET /api/v1/admin/audit-logs`, `GET /api/v1/admin/audit-logs/:id`.
- **Medical Privacy:** Admin endpoints never expose raw patient nail scan images or clinical chat transcripts without explicit audited authorization (see `docs/ADMIN_MEDICAL_PRIVACY.md`).
