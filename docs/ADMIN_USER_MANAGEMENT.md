# Admin User Management & Account Suspension — Naillix

## 1. Patient Administration (`GET /api/v1/admin/patients`, `GET /api/v1/admin/patients/:id`)
- Requires `patients:read`.
- Supports paginated search by name/email and status filtering.
- Returns strictly non-clinical administrative metadata (account status, locale, email verification flag, active subscription summary, aggregate counts, verified spend, and status history).
- **Explicitly Excluded:** Medical history, allergies, medications, nail scan images, AI diagnoses/reports, clinical notes, private chat messages, and password/token credentials.

## 2. Account Suspension (`POST /api/v1/admin/accounts/:id/suspend`)
- Requires `accounts:suspend`. Suspending an administrator additionally requires `super_admin` and is blocked if targeting self (`403`) or the final active `super_admin` (`409`).
- Executes atomically inside a `Serializable` transaction:
  1. Sets `users.status = 'suspended'`.
  2. Revokes all active `refresh_tokens` (`revokedAt = NOW()`).
  3. Deactivates all active `device_registrations` (`invalidatedReason = 'account_suspended'`).
  4. Appends an immutable `account_status_history` row and `admin.account_suspended` `audit_logs` entry.
  5. Sets Redis `revoked:user_before:<userId>` so active JWTs are rejected immediately.
- **Preservation Policy:** Suspension NEVER deletes patient medical records, NEVER silently cancels paid consultations, and NEVER confiscates doctor earnings. Instead, it returns `reviewFlags` (`openConsultationsRequiringReview`, `pendingSettlementsRequiringReview`) for audited manual resolution.

## 3. Reactivation & Status History
- `POST /api/v1/admin/accounts/:id/reactivate` transitions `suspended -> active` with an audited reason.
- `GET /api/v1/admin/accounts/:id/status-history` returns the immutable status transition timeline.
