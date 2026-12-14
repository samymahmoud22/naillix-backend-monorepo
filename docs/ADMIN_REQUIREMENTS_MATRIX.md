# Admin Requirements Matrix — Naillix

Maps every confirmed Admin Portal screen from `figma_extracted/` (`page_02`, `page_03` Section 6, `page_05` Sections 4, 12, 18–21, 25–26) to backend operations, endpoints, permissions, and status.

| Figma Screen / Workflow | Endpoint(s) | Required Permission | Sensitive Data Class | Implementation Status |
|---|---|---|---|---|
| Admin Dashboard (Operational KPIs) | `GET /admin/dashboard` | `dashboard:read` | Aggregated non-PHI | Implemented (Phase 15) |
| Admin Financial Overview & 7-Day Revenue | `GET /admin/dashboard/financial` | `dashboard:financial` | Verified financial aggregates | Implemented (Phase 15); Paymob/Payout `PENDING_CONFIGURATION` |
| Payments List, Detail & Reconciliation | `GET /admin/payments*`, `POST /admin/payments/:ref/reconcile` | `payments:read`, `payments:reconcile` | Financial | Reused (Phase 11) + Granular Guard (Phase 15) |
| Issue Refund | `POST /admin/payments/:ref/refunds` | `payments:refund` | High-risk financial | Reused (Phase 11) + Granular Guard (Phase 15) |
| Payments CSV Export | `GET /admin/exports/payments.csv` | `exports:financial` | Financial (no PAN/IBAN) | Implemented (Phase 15) |
| Tuesday Settlements & Payouts | `GET/POST /admin/settlements*` | `settlements:*` + env UUID grant | High-risk financial | Reused (Phase 13) + Granular Guard (Phase 15); `PEND-05` open |
| Doctors List & Verification Queue | `GET /admin/doctors`, `GET /admin/doctors/:id` | `doctors:read`, `verification:read` | Operational / Verification | Reused (Phase 06) + Granular Guard (Phase 15) |
| Inspect Verification Documents | `GET /admin/doctors/:id/documents/:docId/download` | `verification:documents:read` | Restricted Identity PII | Reused (Phase 06) + Granular Guard (Phase 15) |
| Approve / Request Changes / Reject Doctor | `POST /admin/doctors/:id/verify` | `verification:decide` | High-risk credentialing | Reused (Phase 06) + Granular Guard (Phase 15) |
| Invite / Add Doctor or Administrator | `POST /admin/invitations`, `POST /admin/invitations/accept` | `invitations:manage` | Security credentialing | Implemented (Phase 15) |
| Patient List & Patient Detail | `GET /admin/patients`, `GET /admin/patients/:id` | `patients:read` | Non-clinical summary (PHI excluded) | Implemented (Phase 15) |
| Suspend / Reactivate Account & History | `POST /admin/accounts/:id/suspend`, `/reactivate`, `GET /status-history` | `accounts:suspend` | High-risk account lifecycle | Implemented (Phase 15) |
| Account Details & Role Permissions | `GET/POST /admin/roles*` | `roles:manage` | High-risk RBAC | Implemented (Phase 15) |
| Appointments & Consultations Ops | `GET /admin/appointments`, `GET /admin/consultations/:id` | `appointments:read`, `consultations:read` | Operational (notes/video tokens excluded) | Implemented (Phase 15) |
| AI Scan Processing Ops | `GET /admin/scans` | `scans:ops_read` | Operational (images/predictions excluded) | Implemented (Phase 15); `TASK-07.2` open |
| Plans & Subscriptions Management | `GET/PATCH /admin/plans*`, `GET /admin/subscriptions` | `plans:manage`, `subscriptions:read` | Billing / Pricing (`isPriceConfirmed` preserved) | Reused (Phase 12) + Extended (Phase 15) |
| Audit Logs & System Health / Jobs | `GET /admin/audit-logs*`, `GET /admin/system/health`, `GET /admin/jobs` | `audit:read`, `system:health_read`, `jobs:read` | Security / Ops (sanitized) | Implemented (Phase 15) |
