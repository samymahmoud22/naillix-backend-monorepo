# Recent Authentication & Step-Up Policy — Naillix

| Sensitive Operation | Endpoint | Reauthentication / Freshness Control |
|---|---|---|
| Password-enabled account deletion | `DELETE /api/v1/users/me` | Current Argon2id password verified on request |
| Passwordless OAuth account deletion (`TASK-04.3`) | `DELETE /api/v1/users/me` | Fresh OIDC ID token (`reauthProvider`, `reauthIdToken`) verified via JWKS, matched to `oauth_accounts(provider, providerUserId)`, `emailVerified: true`, and single-use Redis replay guard (`600s`) |
| Password change | `POST /api/v1/auth/change-password` | Current password verification + password history check + session revocation |
| Doctor payout bank update | `PUT /api/v1/doctors/me/bank` | Current password verification on request |
| Admin role assign / revoke | `POST /api/v1/admin/roles/{assign,revoke}` | `@RequireRecentMfa()` (`ADMIN_MFA_STEPUP_TTL_SEC`, default 900s) |
| Admin / doctor invitation create / revoke | `POST /api/v1/admin/invitations*` | `@RequireRecentMfa()` |
| Account suspend / reactivate | `POST /api/v1/admin/accounts/:id/{suspend,reactivate}` | `@RequireRecentMfa()` |
| Payment refund | `POST /api/v1/admin/payments/:ref/refunds` | `@RequireRecentMfa()` |
| Settlement approve / payout | `POST /api/v1/admin/settlements/:id/{approve,payout}` | `@RequireRecentMfa()` + env UUID grant |
| Financial CSV export | `GET /api/v1/admin/exports/payments.csv` | `@RequireRecentMfa()` |
| Disable Admin MFA | `POST /api/v1/admin/mfa/disable` | Active MFA step-up **AND** current password verification |
