# Admin Web Frontend Integration Guide — Naillix

Guide for the future React / Next.js Admin Portal consuming `/api/v1/admin/*`.

## 1. Authentication & Capability Discovery
1. Sign in via `POST /api/v1/auth/login` (`role` must be `admin`).
2. Immediately call `GET /api/v1/admin/roles/me` to retrieve `{ roles, permissions, isSuperAdmin }`.
3. Use `permissions` to conditionally render navigation sections (e.g., show Financial Dashboard only if `dashboard:financial` is present; show Verification Queue only if `verification:read` is present). Never rely on UI hiding alone — the backend enforces every permission live on every request.
4. Handle `403 Forbidden` gracefully by refreshing `GET /api/v1/admin/roles/me` (role revocations take effect immediately).

## 2. Invitation Acceptance Page
- Route: `/admin/accept-invitation?token=<rawToken>` (token comes from the invitation email).
- Submit `POST /api/v1/admin/invitations/accept` with `{ token, fullName, password }`.
- Handle `409 Conflict` for already-accepted, revoked, or expired tokens.

## 3. Caching & Privacy
- All `/api/v1/admin/*` responses return `Cache-Control: private, no-store`; do not persist sensitive admin responses to `localStorage`.
- Download CSV exports using authenticated `fetch` with `Authorization: Bearer <token>` and `Blob` download rather than passing tokens in query strings.
- Never cache presigned doctor verification document URLs; request a fresh short-lived URL per inspection via `GET /api/v1/admin/doctors/:id/documents/:documentId/download`.
