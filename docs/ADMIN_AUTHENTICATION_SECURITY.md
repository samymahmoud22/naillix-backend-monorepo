# Admin Authentication & Security — Naillix

## 1. Shared Authentication Pipeline
Administrators authenticate through the standard `/api/v1/auth/login` flow (no separate shadow auth system):
- Argon2id password verification + password history enforcement.
- Short-lived HS256 JWT access token + rotating hashed refresh tokens.
- Live PostgreSQL + Redis session check (`JwtAuthGuard`): revoked sessions, suspended admins (`403`), and deleted admins (`401`) are rejected immediately.

## 2. Live Permission Enforcement & Revocation
- `AdminPermissionsGuard` queries `admin_role_assignments` live on every admin request.
- When an administrator's role is revoked via `POST /api/v1/admin/roles/revoke`, the revocation takes effect **on the very next HTTP request** without waiting for JWT expiration.
- Self-role assignment and self-suspension are blocked (`403`).
- Revoking or suspending the final active `super_admin` is blocked (`409`) inside a `Serializable` transaction.

## 3. Emergency Access Recovery
If all human `super_admin` accounts lose credentials, recovery MUST occur via controlled infrastructure access (database maintenance / deployment runbook):
1. Verify operator authorization and open an incident ticket.
2. Execute a controlled password reset or insert a new `super_admin` `admin_role_assignments` row for a verified backup administrator account.
3. Audit the recovery event in `audit_logs` and rotate affected credentials immediately.

## 4. Administrator MFA Status (Production Release Blocker)
- **Current Status:** `PENDING_PRODUCTION_IMPLEMENTATION` (NOT enabled).
- TOTP / WebAuthn MFA for administrator accounts is explicitly tracked as a mandatory production release blocker in [PRODUCTION_RELEASE_BLOCKERS.md](PRODUCTION_RELEASE_BLOCKERS.md).
