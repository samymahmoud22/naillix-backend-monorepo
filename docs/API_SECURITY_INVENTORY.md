# API Security Inventory — Naillix Backend (143 Swagger Paths / 159 Operations)

| Domain / Prefix | Ops | Auth | Role / Permission | Rate Limit | Audit / Privacy Controls |
|---|---:|---|---|---|---|
| `/api/v1/health/*` | 2 | `@Public()` | None | Standard | Exposes liveness/readiness only; zero secrets |
| `/api/v1/auth/*` | 16 | Mixed (`@Public()` login/register/OTP/refresh; JWT on `/me`, `/logout*`, `/change-password`) | Any authenticated | Strict Redis `@AuthRateLimit` | Argon2id, refresh rotation + reuse detection, OTP single-use |
| `/api/v1/users/me*` | 7 | JWT | Self only | Standard | `DELETE /me` requires password or verified OAuth re-auth (`TASK-04.3`) |
| `/api/v1/patients/me*` | 3 | JWT | `patient` (own) | Standard | Private EXIF-stripped avatar; PHI scoped strictly to owner |
| `/api/v1/doctors*` | 8 | JWT / Public discovery | `doctor` (own) / public verified-only directory | Standard | Unverified/suspended excluded from public directory |
| `/api/v1/doctors/me/{documents,verification}*` | 6 | JWT | `doctor` (own) | Standard | Magic-byte, PDF structure, ClamAV/EICAR scan, private S3 |
| `/api/v1/scans*` | 7 | JWT | `patient` (own) / linked `doctor` read | Scan rate limits | Private S3, entitlement-gated PDF report, atomic audit |
| `/api/v1/consultations*` | 13 | JWT | Participant (`patient`/`doctor`) | Standard | Partial unique index prevents double-booking; single-use LiveKit ticket |
| `/api/v1/conversations*` | 7 | JWT | Participant (`patient`/`doctor`) | Chat upload/send limits | `Cache-Control: private, no-store`; private S3 chat images |
| `/api/v1/payments*` & `/api/v1/billing/*` | 9 | JWT (Webhook `@Public()` HMAC-SHA512) | Owner / Paymob signed | Payment limits | Server pricing, idempotent `provider_txn_id`, no raw PAN |
| `/api/v1/plans` & `/api/v1/subscriptions*` | 6 | Public plans / JWT subscriptions | Owner | Standard | `isPriceConfirmed` preserved; centralized `EntitlementService` |
| `/api/v1/doctors/me/{earnings,payments,bank,settlements}*` | 7 | JWT + `@RequireVerifiedDoctor` + Pro | `doctor` (own) | Standard | AES-256-GCM IBAN, masked last4, password-verified bank writes |
| `/api/v1/notifications*` | 8 | JWT | Self only | Standard | Encrypted FCM tokens (`tokenPreview` only), PHI-free templates |
| `/api/v1/admin/*` (including `/admin/mfa/*`, `/admin/doctors*`, `/admin/payments*`, `/admin/plans*`, `/admin/settlements*`) | 58 | JWT (`POST /invitations/accept` `@Public()`) | `admin` + live `AdminPermissionsGuard` + `@RequireRecentMfa()` on high-risk ops + `FinancePermissions` UUID grants on settlements | Strict on MFA/invitations/payments | `Cache-Control: private, no-store`; sanitized audit logs; formula-safe CSV; PHI excluded |
| **Socket.IO `/chat` & `/notifications`** | 10 events | JWT handshake + periodic DB revalidation | Room participants / `user:<id>` | Socket event throttles | Redis pub/sub multi-instance; zero cross-room leaks |
| **Internal FastAPI (`apps/ai-service`)** | 3 (`/health`, `/ready`, `/infer`) | Shared `X-AI-Service-Key` on `/infer` | Internal network only | Bounded pool | No external URL fetching (zero SSRF); image decode/size gates |
