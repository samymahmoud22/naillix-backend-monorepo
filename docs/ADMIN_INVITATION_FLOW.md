# Admin & Doctor Invitation Flow — Naillix

1. **Creation (`POST /api/v1/admin/invitations`):**
   - Requires `invitations:manage`.
   - Validates `targetUserRole` (`admin` or `doctor`). For `admin`, requires an existing `adminRoleCode` whose permissions are strictly within the inviter's delegation scope.
   - Rejects duplicate active accounts (`409`) and duplicate pending invitations for the same email (`409`, enforced by partial unique index `uq_admin_pending_invitation_email`).
   - Generates a 32-byte (`64` hex chars) cryptographically random token, stores only `SHA-256(token)` in `admin_invitations.token_hash`, sets `expiresAt = NOW() + ADMIN_INVITATION_EXPIRY_HOURS`, records `admin.invitation_created` in `audit_logs`, and emails the single-use token via `MailService` (never sends a password; never returns the raw token in the HTTP response).
2. **Acceptance (`POST /api/v1/admin/invitations/accept`, `@Public()`, rate-limited):**
   - Hashes submitted token and executes inside a `Serializable` transaction with atomic `WHERE id = ... AND status = 'pending'` claim (prevents concurrent replay).
   - Rejects unknown (`404`), accepted/revoked/expired (`409`) tokens.
   - Hashes the invitee's chosen password with Argon2id, creates `users` + `password_history` + `notification_preferences`, assigns the exact `admin_role_assignments` row (for `admin`) or pending `doctor_profiles` row (for `doctor`, still requiring verification), and logs `admin.invitation_accepted`.
3. **Revocation (`POST /api/v1/admin/invitations/:id/revoke`):**
   - Marks pending invitation `revoked` and logs `admin.invitation_revoked`. Revoked tokens cannot be accepted.
