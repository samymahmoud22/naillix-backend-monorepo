# Administrative Permissions Matrix — Naillix

## 1. System Administrative Roles (8 Seeded Roles)

| Role Code | Primary Responsibility | Key Permissions Granted | Explicitly Denied |
|---|---|---|---|
| `super_admin` | Platform governance | All 26 `AdminPermission` scopes | Settlement approval/payout still requires separate env UUID grants (`FinancePermissions`) |
| `user_admin` | Account lifecycle | `dashboard:read`, `patients:read`, `doctors:read`, `accounts:suspend`, `appointments:read`, `consultations:read`, `audit:read` | Verification docs/decisions, refunds, settlements, roles, invitations, exports |
| `verification_admin` | Doctor credentialing | `dashboard:read`, `doctors:read`, `verification:read`, `verification:documents:read`, `verification:decide`, `audit:read` | Refunds, settlements, user suspension, roles, invitations, exports |
| `financial_reviewer` | Financial oversight | `dashboard:read`, `dashboard:financial`, `payments:read`, `subscriptions:read`, `settlements:read`, `exports:financial`, `audit:read` | Refunds, settlement approval/execution, verification docs, roles, suspension |
| `settlement_approver` | Payout approval | `dashboard:read`, `dashboard:financial`, `payments:read`, `settlements:read`, `settlements:approve`, `audit:read` | Settlement payout execution, verification docs, roles |
| `settlement_operator` | Payout dispatch | `dashboard:read`, `dashboard:financial`, `settlements:read`, `settlements:execute`, `audit:read` | Settlement approval, refunds, verification docs, roles |
| `operational_support` | Read-only support | `dashboard:read`, `patients:read`, `doctors:read`, `appointments:read`, `consultations:read`, `scans:ops_read`, `system:health_read` | All mutations, financial dashboard, verification docs/decisions, audit logs, exports |
| `readonly_analyst` | Analytics reporting | `dashboard:read`, `dashboard:financial`, `patients:read`, `doctors:read`, `appointments:read`, `consultations:read`, `subscriptions:read`, `payments:read` | All mutations, exports, audit logs, verification docs |

## 2. Endpoint Permission Map (Default-Deny)

Every `/api/v1/admin/*` route requires `RolesGuard('admin')` + `AdminPermissionsGuard`:
- **Dashboard:** `GET /admin/dashboard` (`dashboard:read`), `GET /admin/dashboard/financial` (`dashboard:financial`).
- **Roles & Invitations:** `GET/POST /admin/roles*` (`roles:manage`, except `GET /admin/roles/me` for any authenticated admin); `GET/POST /admin/invitations*` (`invitations:manage`, except `@Public() POST /admin/invitations/accept`).
- **Patients & Accounts:** `GET /admin/patients*` (`patients:read`); `POST /admin/accounts/:id/{suspend,reactivate}`, `GET /status-history` (`accounts:suspend`).
- **Doctors & Verification (Phase 06 reused):** `GET /admin/doctors` (`doctors:read`), `GET /admin/doctors/:id` & `verification-history` (`verification:read`), `GET /documents/:docId/download` (`verification:documents:read`), `POST /:id/verify` (`verification:decide`).
- **Operations:** `GET /admin/appointments` (`appointments:read`), `GET /admin/consultations/:id` (`consultations:read`), `GET /admin/scans` (`scans:ops_read`), `GET /admin/subscriptions` (`subscriptions:read`), `GET /admin/system/health` (`system:health_read`), `GET /admin/jobs` (`jobs:read`).
- **Payments & Plans (Phase 11–12 reused):** `GET /admin/payments*` (`payments:read`), `POST /:ref/refunds` (`payments:refund`), `POST /:ref/reconcile` (`payments:reconcile`); `GET /admin/plans` (`subscriptions:read`), `PATCH /admin/plans/:code` (`plans:manage`).
- **Settlements (Phase 13 reused):** `GET /admin/settlements*` (`settlements:read` + `SETTLEMENT_REVIEWERS`), `GET /export` (`exports:financial` + `SETTLEMENT_REVIEWERS`), `POST /:id/{approve,review}` (`settlements:approve` + `SETTLEMENT_APPROVERS`), `POST /:id/payout` (`settlements:execute` + `SETTLEMENT_OPERATORS`).
- **Audit & Exports:** `GET /admin/audit-logs*` (`audit:read`), `GET /admin/exports/payments.csv` (`exports:financial` + `@RequireRecentMfa()`), `GET /admin/exports/patients.csv` (`exports:operational`).
- **Admin MFA (`/api/v1/admin/mfa/*`):** `GET /status`, `POST /enroll`, `POST /confirm`, `POST /verify`, `POST /recovery`, `POST /disable` (requires current password + active step-up). High-risk mutations (`roles/assign`, `roles/revoke`, `invitations`, `accounts/suspend`, `accounts/reactivate`, `payments/refunds`, `settlements/approve`, `settlements/payout`, `exports/payments.csv`) additionally enforce `@RequireRecentMfa()`.
