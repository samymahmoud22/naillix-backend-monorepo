# API Endpoints — Naillix (Second-Pass Audited)

Base URL: `/api/v1`

---

## 1. Auth, OAuth, Sessions & Account Lifecycle
| Method | Endpoint | Auth / Role | Description |
| :--- | :--- | :--- | :--- |
| `POST` | `/auth/register` | Public | Register `patient` or `doctor` (never `admin`); hashes password (Argon2id) and sends 6-digit email OTP |
| `POST` | `/auth/verify-email` | Public | Verify single-use 6-digit email OTP (`purpose=email_verify`) |
| `POST` | `/auth/resend-otp` | Public | Resend 6-digit verification or password-reset OTP (cooldown & hourly rate limited) |
| `POST` | `/auth/login` | Public | Email + password sign in (`rememberMe` flag) -> short-lived JWT access + rotating refresh token |
| `POST` | `/auth/refresh` | Public | Transaction-safe refresh token rotation with reuse detection & family invalidation |
| `POST` | `/auth/forgot-password` | Public | Request 6-digit password reset OTP (`purpose=password_reset`, enumeration-resistant) |
| `POST` | `/auth/verify-reset-otp` | Public | Exchange valid 6-digit password reset OTP for a short-lived single-use `resetToken` |
| `POST` | `/auth/reset-password` | Public | Reset password via `resetToken` (or `email` + `code`), enforcing `password_history` & revoking all sessions |
| `POST` | `/auth/oauth/google` | Public | Sign in / register via Google OAuth RS256 ID token (`PENDING_CONFIGURATION` until `GOOGLE_CLIENT_ID` set) |
| `POST` | `/auth/oauth/apple` | Public | Sign in / register via Apple Sign In RS256 ID token (`PENDING_CONFIGURATION` until `APPLE_SERVICE_ID` set) |
| `POST` | `/auth/change-password` | Authenticated | Change password (requires `currentPassword`), enforces `password_history`, revokes active sessions |
| `POST` | `/auth/logout` | Authenticated | Revoke current session and blacklist current JWT `jti` |
| `POST` | `/auth/logout-all` | Authenticated | Sign out from all devices (revokes all user refresh tokens & active access tokens) |
| `GET` | `/auth/me` | Authenticated | Get current authenticated user safe profile, phone, avatar & doctor verification status *(reused by Phase 04)* |
| `GET` | `/auth/sessions` | Authenticated | List active non-revoked sessions across devices for current user |
| `DELETE` | `/auth/sessions/:sessionId` | Authenticated | Revoke a specific active session belonging to current user |
| `PATCH` | `/users/me` | Authenticated | Update personal info (`fullName`, `phone`, `locale`, `timezone`); rejects immutable fields (`email`, `role`, `status`) |
| `PATCH` | `/users/me/avatar` | Authenticated | Update profile picture metadata (`storageKey`, `mimeType`, `fileSizeBytes`) via deferred storage port |
| `PATCH` | `/users/me/preferences` | Authenticated | Update language (`en`, `ar`, `fr`) & IANA timezone preferences |
| `GET` | `/users/me/notification-preferences` | Authenticated | Retrieve current user's role-scoped notification preferences (`securityAndPaymentAlerts` always `true`) |
| `PUT` | `/users/me/notification-preferences` | Authenticated | Update role-permitted notification toggles (`patient`/`doctor`/`admin` field boundaries enforced) |
| `DELETE` | `/users/me` | Authenticated | Permanent account deletion (requires `currentPassword`, blocks active bookings, anonymizes PII, revokes sessions) |

## 2. Patient Profile & Health Info *(Implemented — Phase 05)*
| Method | Endpoint | Auth / Role | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/patients/me` | Patient | Profile, health info (`allergies`, `medicalConditions`, `inheritedConditions`, `currentMedications`, `notesForDoctor`), signed avatar URL, completion flag, and live counts (`scansCount`, `doctorsCount`, `consultationsCount`) |
| `PUT` | `/patients/me` | Patient | Update personal & health info (`dateOfBirth`, `gender`, `allergies`, `medicalConditions`, `inheritedConditions`, `currentMedications`, `notesForDoctor`) |
| `POST` | `/patients/me/avatar` | Patient | Multipart upload (`file`, max 10 MB JPEG/PNG/WebP); validates magic bytes, strips EXIF, stores privately in MinIO/S3, replaces prior avatar object, returns short-lived presigned URL |

## 3. AI Nail Scans & Reports
| Method | Endpoint | Auth / Role | Description |
| :--- | :--- | :--- | :--- |
| `POST` | `/scans` | Patient | UUID Idempotency-Key required. JSON creates a draft. Multipart with images queues an atomic submission. Returns 201. |
| `POST` | `/scans/:id/images` | Owner | Append repeated multipart images to a draft under its stored limit. Returns 201. |
| `POST` | `/scans/:id/submit` | Owner | Submit a nonempty draft. Returns 202. Poll the details endpoint. |
| `GET` | `/scans` | Patient | List/search scans (`status=healthy|monitor|see_a_doctor|reviewed|pending`, `q=`) |
| `GET` | `/scans/:id` | Patient / Linked Doctor | Get scan details, photos (pre-signed URLs), AI preview or full report, and doctor review |
| `GET` | `/scans/:id/pdf` | Owner | PDF of a completed real screening with a current Plus entitlement or a stored per-report unlock. |
| `DELETE` | `/scans/:id` | Owner | Soft-delete from history and stop future processing. Returns 204. |

See the [scan module](AI_SCANNING_MODULE.md) for ownership, pagination, error codes and examples. The [internal inference API](AI_SERVICE_ARCHITECTURE.md) runs on the private service.

## 4. Doctors Directory, Profile, Availability & Scan Reviews *(Directory, Self-Profile, Avatar & Availability Implemented — Phase 05)*
| Method | Endpoint | Auth / Role | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/doctors` | Authenticated | Search & filter verified, active, email-verified, `Naillix Pro`-subscribed doctors (`q=`, `specialty=`, `consultationType=`, `location=`, `minFee=`, `maxFee=`, `minRating=`, `availableToday=true`, `sort=top_rated\|best_price\|experience`, `page=`, `limit=`) |
| `GET` | `/doctors/:id` | Authenticated | Public doctor profile, clinic info, supported consultation types, fees, availability slots, and anonymized recent reviews |
| `GET` | `/doctors/me` | Doctor | Doctor dashboard KPIs, verification status, `Naillix Pro` subscription status, fees, availability, and profile |
| `PUT` | `/doctors/me` | Doctor | Update professional profile, clinic info, and configurable consultation fees (`videoFeeEgp`, `chatFeeEgp`, `clinicFeeEgp`, `sessionDurationMin`) |
| `POST` | `/doctors/me/avatar` | Doctor | Multipart upload (`file`, max 10 MB JPEG/PNG/WebP) to private MinIO/S3 storage with EXIF removal & old-avatar cleanup |
| `GET` | `/doctors/me/availability` | Doctor | Retrieve doctor timezone (`Africa/Cairo` default) and weekly recurring availability slots |
| `PUT` | `/doctors/me/availability` | Doctor | Atomically replace weekly recurring hours (`dayOfWeek`, `startTime`, `endTime`, `isAvailable`) & optional IANA `timezone` (rejects invalid ranges, duplicates, overlaps) |
| `POST` | `/doctors/me/documents` | Doctor | Upload or safely replace verification doc (`medical_license`, `national_id`, `specialty_certificate`, max 10 MB PDF/JPEG/PNG; magic-byte & PDF structure validated) *(Phase 06)* |
| `GET` | `/doctors/me/documents` | Doctor | List metadata of doctor's uploaded verification documents *(Phase 06)* |
| `GET` | `/doctors/me/documents/:docType/download` | Doctor | Generate short-lived presigned attachment download URL for doctor's own verification doc *(Phase 06)* |
| `GET` | `/doctors/me/verification` | Doctor | Verification application status, missing profile/doc checklist, capabilities, documents, and history *(Phase 06)* |
| `POST` | `/doctors/me/verification/submit` | Doctor | Submit complete verification application (`409` on duplicate submit, `400` if incomplete) *(Phase 06)* |
| `POST` | `/doctors/me/verification/resubmit` | Doctor | Resubmit application after `changes_requested` / `rejected` once rejected docs are replaced *(Phase 06)* |
| `GET` | `/doctors/me/verification/history` | Doctor | Retrieve chronological verification audit timeline *(Phase 06)* |
| `GET` | `/doctors/me/scans/pending` | Doctor (Verified+Pro) | List patient scans queued for review |
| `POST` | `/doctors/me/scans/:scanId/review` | Doctor (Verified+Pro) | Submit clinical review OR request new photo (`reasons[]`, `message`) |
| `GET` | `/doctors/me/earnings` | Doctor (Verified+Pro) | Earnings overview (`period=week|month|year`), breakdown by type, next configured Tuesday preparation |
| `GET` | `/doctors/me/payments` | Doctor (Verified+Pro) | Consultation journal with kind and date filters |
| `GET` | `/doctors/me/settlements`, `/doctors/me/settlements/:id` | Doctor (Verified+Pro) | Own settlement history, details and payout status |
| `GET`, `PUT` | `/doctors/me/bank` | Doctor (Verified+Pro) | Masked destination and password-confirmed IBAN change |

## 5. Consultations, Rescheduling, Video & Ratings
| Method | Endpoint | Auth / Role | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/doctors/:id/slots` | Patient | Eligible clinic/video slots on a doctor-local date. Optional display timezone and owned appointment ID for rescheduling. |
| `POST` | `/consultations` | Patient | Book clinic/video with a UUID Idempotency-Key. Returns a pending-payment hold and server-priced EGP metadata. |
| `GET` | `/consultations` | Patient / Doctor | List consultations (`type=`, `status=`, `timeframe=today|upcoming|past`) |
| `GET` | `/consultations/:id` | Participant | Status, revision, price and timestamps. Linked scan access follows Phase 07 authorization. |
| `POST` | `/consultations/:id/reschedule` | Owning patient | Current `version` and `newScheduledAt`. Conflicts return 409. Additional fee is `0.00` EGP. |
| `POST` | `/consultations/:id/cancel` | Participant | Send current `version` and optional `reason`. Classifies the two-hour window and releases the slot. |
| `POST` | `/consultations/:id/accept` | Doctor (Verified+Pro) | Accept pending consultation request |
| `POST` | `/consultations/:id/decline` | Doctor (Verified+Pro) | Decline pending consultation request (triggers refund eligibility) |
| `POST` | `/consultations/:id/notes` | Doctor (Verified+Pro) | Save consultation notes (`impression`, `followUpInterval`, `notesForPatient`) and mark completed |
| `POST` | `/consultations/:id/video-token` | Patient / Doctor | Generate telehealth video room token (active 5 min before `scheduledAt`) |
| `POST` | `/consultations/:id/rating` | Patient | Submit star rating (1–5) + comment for completed consultation |
| `POST` | `/consultations/:id/start` | Assigned verified Pro doctor | Record the clinical start of a paid scheduled visit |
| `GET` | `/consultations/:id/notes` | Participant | Read final patient-visible notes under the clinical access policy |
| `GET` | `/consultations/:id/rating` | Participant | Read consultation rating |
| `GET` | `/consultations/:id/attendance` | Participant | Ordered observed video arrivals and departures |

The [booking contract](APPOINTMENTS_MODULE.md) covers history, pagination and revisions. The [consultation contract](CONSULTATIONS_MODULE.md) covers clinic/video care, trusted payment evidence, ownership, DTOs and errors. POST /api/v1/video/webhook verifies signed provider callbacks. POST /api/v1/video/admit consumes signaling credentials. See [callback contracts](VIDEO_CALL_SECURITY.md).

## 6. Real-Time Messaging & Notifications
| Method | Endpoint | Auth / Role | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/conversations` | Patient / Doctor | List conversations (`filter=all|unread|favorites`, `q=`) |
| `GET` | `/conversations/:id/messages` | Patient / Doctor | Paginated messages |
| `POST` | `/conversations/:id/messages` | Patient / Doctor | Send text or image attachment (e.g., retaken nail photo) |
| `PATCH` | `/conversations/:id/favorite` | Patient / Doctor | Toggle favorite flag |
| `POST` | `/conversations/:id/read` | Patient / Doctor | Mark messages as read |
| `GET` | `/notifications` | Authenticated | List notifications (`filter=all|unread`) |
| `POST` | `/notifications/read-all` | Authenticated | Mark notifications as read |
| `GET` / `PUT` | `/notifications/preferences` | Authenticated | Get / update notification channel toggles |

## 7. Subscriptions, Paymob Payments & Billing
| Method | Endpoint | Auth / Role | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/plans`, `/plans/:code` | Public | Free, monthly and annual catalog, role filter, candidate prices and availability |
| `GET` | `/subscriptions/me`, `/subscriptions/history` | Patient / Doctor | Own feature access, paid periods, renewal eligibility, pending reference and receipts |
| `POST` | `/subscriptions/checkout`, `/subscriptions/renew` | Patient / Doctor | Start a purchase or manual same-plan renewal with server pricing |
| `POST` | `/subscriptions/cancel` | Patient / Doctor | Retain paid access through the end of the selected period |
| `PUT` | `/subscriptions/me/payment-method` | Patient / Doctor | Select an owned saved payment reference |
| `GET` | `/admin/plans` | Admin | Paid catalog including disabled plans |
| `PATCH` | `/admin/plans/:code` | Admin | Enable or disable sales and propose prices. [Subscription contract](SUBSCRIPTIONS_MODULE.md) |
| `GET` | `/billing/invoices` | Patient / Doctor | List subscription billing history |
| `GET` | `/billing/invoices/:id`, `/billing/invoices/:id/pdf` | Patient / Doctor | Get own receipt detail or download PDF |
| `POST` | `/payments/checkout` | Patient | Initiate consultation payment (`bank_card`, `mobile_wallet`, `aman`, `masary`, `valu`) |
| `POST` | `/payments/paymob/webhook` | Paymob Server | HMAC-verified, idempotent payment/refund webhook |
| `GET` | `/payments/:referenceCode` | Authenticated | Payment outcome & receipt (`NLX-2026-004871`) |

## 8. Admin Portal
| Method | Endpoint | Auth / Role | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/admin/dashboard` | Admin | KPIs (total payments, txn count, success rate, pending settlements, 7-day revenue, method split) |
| `GET` | `/admin/payments` | Admin | Paginated Paymob transactions (`q=`, `method=`, `status=`) |
| `GET` | `/admin/payments/export` | Admin | Export transactions as CSV |
| `GET` | `/admin/payments/:id` | Admin | Full payment timeline, patient/doctor info, receipt |
| `POST` | `/admin/payments/:id/refund` | Admin | Trigger Paymob refund to original payment method |
| `GET` | `/admin/settlements` | Granted reviewer | Filter weekly batches by status, doctor UUID and date |
| `GET` | `/admin/settlements/:id` | Granted reviewer | Settlement batch details and included consultation references |
| `GET` | `/admin/settlements/report`, `/admin/settlements/export` | Granted reviewer | Financial summary and filtered CSV |
| `GET` | `/admin/settlements/issues`, `/admin/settlements/audit` | Granted reviewer | Discrepancies and audit records |
| `POST` | `/admin/settlements/:id/approve`, `/admin/settlements/:id/review` | Granted approver | Approve or hold |
| `POST` | `/admin/settlements/:id/payout` | Granted operator | External execution disabled. [Financial contract](DOCTOR_SETTLEMENTS_MODULE.md) |
| `GET` | `/admin/doctors` | Admin | List verification applications (`status=pending\|verified\|changes_requested\|rejected\|suspended`, `submittedOnly=true`, `q=`, `page=`, `limit=`) *(Phase 06)* |
| `POST` | `/admin/doctors/invite` | Admin | Invite doctor by email (sends onboarding/password setup link) *(Phase 15)* |
| `GET` | `/admin/doctors/:id` | Admin | Doctor verification details, submitted document metadata, checklist readiness & history *(Phase 06)* |
| `GET` | `/admin/doctors/:id/verification-history` | Admin | Retrieve verification audit history timeline *(Phase 06)* |
| `GET` | `/admin/doctors/:id/documents/:documentId/download` | Admin | Generate audited short-lived attachment presigned URL to inspect a doctor's submitted document *(Phase 06)* |
| `POST` | `/admin/doctors/:id/verify` | Admin | Transaction-locked review decision: `approve`, `request_changes`, or `reject` (with `reason`, optional `rejectedDocTypes[]` & checklist; emails doctor via Mailpit) *(Phase 06)* |
| `POST` | `/admin/doctors/:id/suspend` | Admin | Suspend / reactivate doctor account *(Phase 15)* |
| `GET` | `/admin/patients/:id` | Admin | View patient profile, spend, scans, consultations, notes |
| `PATCH` | `/admin/accounts/:id` | Admin | Update account role/status permissions |

## Phase 10 conversation routes

In addition to the messaging routes above, `POST /conversations` accepts an eligible consultation ID, `GET /conversations/:id` returns the caller's thread summary and `GET /conversations/:id/messages/:messageId/attachment` authorizes a short-lived download. The favorite route sets an explicit boolean. Read receipts require the incoming message UUID. See [request and response contracts](CHAT_MODULE.md) and [socket events](WEBSOCKET_EVENTS.md).

## Phase 11 financial API

The implemented routes, request fields, authorization scopes, pagination and receipt operations are listed in the [payments HTTP contract](PAYMENTS_MODULE.md).

---

## Phase 14 — Notifications & Device Registration (`/api/v1/notifications`)

All routes require a valid JWT access token and return `Cache-Control: private, no-store`. Users can only access or mutate their own notifications and device registrations.

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/v1/notifications` | Cursor-paginated in-app notification feed with optional `category` and `unreadOnly` filters |
| `GET` | `/api/v1/notifications/unread-count` | Current unread notification badge count |
| `GET` | `/api/v1/notifications/:id` | Single owned notification detail |
| `PATCH` | `/api/v1/notifications/:id/read` | Mark one owned notification as read (idempotent, emits realtime `notification:read`) |
| `POST` | `/api/v1/notifications/read-all` | Mark all unread owned notifications as read (idempotent, emits realtime `notification:read`) |
| `POST` | `/api/v1/notifications/devices` | Register or rotate an FCM device token bound to the authenticated user & session (atomic account switch) |
| `GET` | `/api/v1/notifications/devices` | List active registered devices for the current user (masked `tokenPreview` only; raw FCM tokens never returned) |
| `DELETE` | `/api/v1/notifications/devices/:id` | Deactivate/remove an owned registered device |

Notification preferences remain on `GET/PUT /api/v1/users/me/notification-preferences` (extended in Phase 14 with `emailEnabled`, `pushEnabled`, and `inAppEnabled`; `securityAndPaymentAlerts` remains immutable `true`). Full contract in [NOTIFICATIONS_MODULE.md](NOTIFICATIONS_MODULE.md).

---

## Phase 15 — Admin Dashboard, Granular RBAC, Invitations & Exports (`/api/v1/admin`)

All `/api/v1/admin/*` routes (except `POST /api/v1/admin/invitations/accept`) require a valid JWT access token, `role = admin`, and the endpoint's granular `@RequireAdminPermissions(...)` grant evaluated live against PostgreSQL. All responses include `Cache-Control: private, no-store`.

| Method | Path | Required Permission | Purpose |
|---|---|---|---|
| `GET` | `/api/v1/admin/dashboard` | `dashboard:read` | Bounded operational KPIs |
| `GET` | `/api/v1/admin/dashboard/financial` | `dashboard:financial` | Authoritative verified financial metrics (EGP) |
| `GET` | `/api/v1/admin/roles` | `roles:manage` | List 8 system admin roles & permissions |
| `GET` | `/api/v1/admin/roles/me` | Authenticated admin | Effective roles & permissions of caller |
| `POST` | `/api/v1/admin/roles/assign` | `roles:manage` | Assign role within delegation scope (no self-assign) |
| `POST` | `/api/v1/admin/roles/revoke` | `roles:manage` | Immediately revoke role (final `super_admin` protected) |
| `GET` | `/api/v1/admin/roles/history` | `roles:manage` | Administrative role assignment/revocation history |
| `POST` | `/api/v1/admin/invitations` | `invitations:manage` | Invite admin (with role) or doctor (token via email) |
| `GET` | `/api/v1/admin/invitations` | `invitations:manage` | List invitations by status |
| `POST` | `/api/v1/admin/invitations/:id/revoke` | `invitations:manage` | Revoke pending invitation |
| `POST` | `/api/v1/admin/invitations/accept` | `@Public()` + token | Single-use invitation acceptance & password setup |
| `GET` | `/api/v1/admin/patients` | `patients:read` | Non-clinical paginated patient list |
| `GET` | `/api/v1/admin/patients/:id` | `patients:read` | Administrative patient detail (PHI/clinical excluded) |
| `POST` | `/api/v1/admin/accounts/:id/suspend` | `accounts:suspend` | Atomic suspension, session/device revocation, review flags |
| `POST` | `/api/v1/admin/accounts/:id/reactivate` | `accounts:suspend` | Audited reactivation of suspended account |
| `GET` | `/api/v1/admin/accounts/:id/status-history` | `accounts:suspend` | Immutable suspension/reactivation history |
| `GET` | `/api/v1/admin/appointments` | `appointments:read` | Operational appointment schedule list |
| `GET` | `/api/v1/admin/consultations/:id` | `consultations:read` | Operational consultation detail (no notes/LiveKit tokens) |
| `GET` | `/api/v1/admin/scans` | `scans:ops_read` | Operational AI scan job metadata (no images/predictions) |
| `GET` | `/api/v1/admin/subscriptions` | `subscriptions:read` | Subscription & plan confirmation list |
| `GET` | `/api/v1/admin/system/health` | `system:health_read` | Restricted operational status (no secrets/env vars) |
| `GET` | `/api/v1/admin/jobs` | `jobs:read` | Queue & reconciliation failure summary |
| `GET` | `/api/v1/admin/audit-logs` | `audit:read` | Cursor-paginated sanitized immutable audit logs |
| `GET` | `/api/v1/admin/audit-logs/:id` | `audit:read` | Sanitized audit detail (access itself audited) |
| `GET` | `/api/v1/admin/exports/payments.csv` | `exports:financial` | Bounded formula-injection-safe payments CSV (audited) |
| `GET` | `/api/v1/admin/exports/patients.csv` | `exports:operational` | Bounded formula-injection-safe non-PHI patients CSV (audited) |

Existing `/admin/doctors*`, `/admin/payments*`, `/admin/plans*`, and `/admin/settlements*` controllers are reused without duplication and now also enforce granular `@RequireAdminPermissions(...)`. Full contract in [ADMIN_MODULE.md](ADMIN_MODULE.md) and [ADMIN_PERMISSIONS_MATRIX.md](ADMIN_PERMISSIONS_MATRIX.md).

---

## Phase 16 — Administrator MFA (`/api/v1/admin/mfa`) & OAuth Re-Auth (`TASK-04.3`)

| Method | Path | Auth / Rate Limit | Purpose |
|---|---|---|---|
| `GET` | `/api/v1/admin/mfa/status` | Admin JWT | Enrollment status, remaining recovery codes, active session step-up flag |
| `POST` | `/api/v1/admin/mfa/enroll` | Admin JWT (10/5m) | Generate AES-256-GCM encrypted TOTP secret & `otpauth://` URI |
| `POST` | `/api/v1/admin/mfa/confirm` | Admin JWT (10/5m) | Verify first TOTP code, activate MFA, issue 8 single-use recovery codes once |
| `POST` | `/api/v1/admin/mfa/verify` | Admin JWT (10/5m) | Verify TOTP challenge (replay-protected) to establish step-up TTL in Redis |
| `POST` | `/api/v1/admin/mfa/recovery` | Admin JWT (5/5m) | Consume one single-use recovery code to establish step-up TTL in Redis |
| `POST` | `/api/v1/admin/mfa/disable` | Admin JWT + step-up + password (5/5m) | Disable MFA and revoke recovery codes (audited) |

- **`DELETE /api/v1/users/me` (Updated Phase 16 / `TASK-04.3`):** Passwordless OAuth-only accounts now require `reauthProvider` (`google` | `apple`) and `reauthIdToken` (with optional `reauthNonce`); typed `confirmationText: "DELETE"` alone is rejected (`400`).
