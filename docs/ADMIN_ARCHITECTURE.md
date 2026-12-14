# Admin Architecture — Naillix

`AdminModule` (`apps/api/src/modules/admin/`) is a `@Global()` NestJS module that orchestrates platform administration without duplicating domain business logic.

```mermaid
flowchart TD
  Req["Admin HTTP Request"] --> RL["AuthRateLimitGuard"]
  RL --> JWT["JwtAuthGuard<br/>(HS256 + Redis + Live User Status)"]
  JWT --> R["RolesGuard (@Roles('admin'))"]
  R --> AP["AdminPermissionsGuard<br/>(Live PostgreSQL Role Assignments)"]
  AP --> New["AdminModule Controllers<br/>(Dashboard, Roles, Invitations, Users, Ops, Audit)"]
  AP --> Existing["Existing Domain Admin Controllers<br/>(Verification, Payments, Plans, Settlements)"]
  Existing --> FP["FinancePermissions<br/>(Env UUID Separation of Duties)"]
```

## Module Separation
- **`AdminPermissionsService` & `AdminPermissionsGuard`:** Live DB permission resolution, delegation scope checks, global `APP_GUARD`.
- **`AdminRolesService`:** System role catalog, assignment/revocation inside `Serializable` transactions, final `super_admin` protection.
- **`AdminInvitationsService`:** Cryptographic token generation, SHA-256 hash storage, `MailService` email delivery, serializable single-use acceptance.
- **`AdminDashboardService`:** Bounded date-range SQL/Prisma aggregations separating operational KPIs from verified financial metrics.
- **`AdminUsersService`:** Non-clinical patient listing/detail, atomic account suspension/reactivation with session + Redis + device token revocation.
- **`AdminOperationsService`:** Read-only operational views for appointments, consultations, AI scans, subscriptions, and BullMQ/reconciliation queues.
- **`AdminAuditService`:** Cursor-paginated sanitized audit viewer + bounded, formula-injection-safe CSV exports.
- **`AdminSystemHealthService`:** Restricted component health & external integration status without exposing secrets or connection strings.
