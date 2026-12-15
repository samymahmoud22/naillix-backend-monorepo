# Security Requirements — Naillix (Second-Pass Audited)

## Clinical access and private calls

The doctor must be assigned, verified and currently entitled. The payment ledger must identify the same patient, visit and amount, with timely server verification. Pending-payment bookings cannot grant medical access. Physician notes are final patient-visible records, and reads are audited. The media gateway consumes one credential digest per handshake and restricts private room entry to the two authorized identities. Signed provider observations are deduplicated. See [video controls](VIDEO_CALL_SECURITY.md) and [clinical records](CLINICAL_NOTES_SECURITY.md).

## Appointment participants and medical data

Booking, moving and cancellation resolve patient and doctor identities from authenticated records. Patient ownership or doctor assignment scopes every appointment query. Doctor eligibility uses the same verification status and current Pro period as the directory. Existing global guards protect the caller. The booking transaction checks the selected provider, including when a patient is the caller.

The server supplies the fee, duration, initial state, hold deadline and participant identities. The whitelist rejects attempts to set protected fields. The scan association verifies ownership and soft-deletion under a database lock. A pending hold grants no clinical access. Cancellation ends the consultation-based scan relationship unless an independent qualifying relationship exists. The Phase 07 PDF and report read checks retain their entitlement and audit requirements. Booking journal metadata omits reasons, scans and financial credentials.

## Phase 07 medical image access

Requests bind the authenticated patient to the scan and its object keys. An eligible doctor must hold current Pro access, verified credentials and a matching booked consultation for this scan and patient or a recorded review relationship. Administrators have no scan-detail route in this module. Sensitive reads and writes create audit events with actor, action and target identifiers. Full results and PDF use the server entitlement. Image links have bounded lifetimes. Queue messages contain only the scan ID. See [scan access and errors](AI_SCANNING_MODULE.md).

## 1. Authentication, OAuth & Session Security
- **Password Hashing:** Argon2id (`memoryCost >= 64MB`, `timeCost >= 3`) with `password_history` enforcement so reset/changed passwords cannot reuse previous passwords.
- **OTP Hardening:** 6-digit OTPs hashed in `otp_codes`, 10-minute TTL, max 5 failed attempts per code, rate-limited resend cooldown (e.g., 60s).
- **OAuth Verification:** Verify Google ID tokens and Apple Identity tokens server-side using official JWKS endpoints before creating/linking `oauth_accounts`.
- **JWT & Refresh Rotation:** Short-lived JWT access tokens (15 min); refresh tokens stored hashed in `refresh_tokens` with automatic rotation and reuse detection.
- **Account Deletion (`DELETE /users/me`):** Currently requires `currentPassword` (or typed `"DELETE"` for passwordless OAuth users), revokes all sessions/tokens immediately, and anonymizes PII while preserving legally required financial/payment ledger integrity. *Tracked Security Follow-Up (`TASK-04.3`):* Replace standalone `"DELETE"` confirmation for OAuth-only accounts with recent verified OAuth re-authentication before deletion.

## 2. Role-Based Authorization (RBAC) & Resource Scoping
- **Global Guard Pipeline (Deny-by-Default):** `AuthRateLimitGuard` -> `JwtAuthGuard` -> `RolesGuard` -> `VerifiedDoctorGuard` -> `ActiveSubscriptionGuard`.
- **Resource Ownership & Anti-IDOR/BOLA (`AuthorizationPolicyService`):** `assertSelf`, `assertSelfOrAdmin`, and `assertParticipant` enforce strict ownership checks across user-scoped and doctor-patient shared resources.
- **Mass Assignment & Immutable Field Protection:** Global `ValidationPipe` (`whitelist: true, forbidNonWhitelisted: true`) rejects attempts to inject `role`, `status`, `email`, `id`, or `passwordHash` into user update payloads (`400 Bad Request`).
- **Patient:** Access only own `patient_profiles`, `nail_scans`, `consultations`, `invoices`, and `conversations`.
- **Doctor:**
  - Unverified or `Naillix Pro`-inactive doctors are blocked (`403 Forbidden`) from `/doctors/me/scans/pending`, accepting consultations, and patient messaging (`@RequireVerifiedDoctor()` + `@RequireActiveSubscription('naillix_pro')`).
  - Verified doctors may view a patient's health info & **full AI scan report** ONLY when a consultation is booked with them or the scan was explicitly sent to them for review.
- **Admin:** Strict `@Roles('admin')` guard on all `/admin/*` endpoints; all admin mutations (doctor approve/reject/suspend, refunds, role edits) recorded in `audit_logs`.

## 3. Medical Data & File Upload Security
- **Encryption & Private Bucket Policy:** TLS 1.2+ in transit; private S3/MinIO bucket enforced via `PutPublicAccessBlock` and explicit `Deny` anonymous `s3:GetObject` bucket policy (`StorageService.ensurePrivateBucket`). All downloads require short-lived pre-signed GET URLs (`S3_PRESIGNED_TTL_SEC=300` default) after ownership/authorization checks (`assertKeyOwnedByUser` and `validateObjectKeySyntax` blocking path traversal `..` and external `http(s)://` injection).
- **Upload Validation & EXIF Stripping:** Inspect binary magic bytes (`JPEG`, `PNG`, `WebP` for images; `%PDF-1.`/`%PDF-2.` for PDFs) instead of trusting client extensions/headers, enforce declared MIME match (when non-`octet-stream`) and configurable size limits (`AVATAR_MAX_BYTES`, `VERIFICATION_DOC_MAX_BYTES`, 10 MB default), decode & re-encode images via `sharp` to strip EXIF/GPS/IPTC/XMP metadata, validate PDF structure (`obj`/`endobj`/`%%EOF`) while rejecting embedded `/JavaScript`, `/JS`, `/Launch`, `/OpenAction`, `/AA`, `/EmbeddedFile`, serve downloads with `ResponseContentDisposition: attachment`, clean up orphan objects on DB rollback, and delete replaced objects.
- **Malware Scanning Boundary (`IMalwareScannerPort`):** Verification uploads pass through `MALWARE_SCANNER_PORT`; until an external AV/CDR engine (e.g., ClamAV) is configured, the default `NoopUnconfiguredMalwareScannerAdapter` explicitly reports `scanner_not_configured` (never claiming files are malware-free).
- **Verification State & Audit Integrity:** `VerificationStatePolicy` + `verificationVersion` optimistic locking block self-approval, incomplete approvals, duplicate submissions, credential swapping while `verified`, and concurrent admin review races (`409 CONFLICTING_VERIFICATION_DECISION`). Audit logs record transitions and admin document access without storing raw files, National ID numbers, or presigned URLs.
- **Medical Audit Log Hygiene:** `PatientsService` logs only updated field names (`{ updatedFields }`) in `audit_logs`, never plaintext allergies, conditions, or medications.

## 4. Payment & Paymob Security
- **HMAC Webhook Validation:** Every `POST /payments/paymob/webhook` must verify Paymob's HMAC-SHA512 signature using the secret key in constant time before processing.
- **Idempotency & Amount Verification:** Deduplicate by `provider_txn_id` and verify `amount_cents` matches the server-side `payments.amount_egp` record (never trust client-submitted prices).
- **PCI-DSS Scope Reduction:** Never store raw card PAN, CVV, or wallet PINs; store only Paymob tokenized card references (`paymob_token`, `last4`, `expiry`).
- **Bank IBAN Protection:** Encrypt `doctor_profiles.payout_bank_iban_enc` at the application layer (AES-256-GCM) using a dedicated KMS/env key.

## 5. API Hardening & Compliance
- **Rate Limiting:** Redis-backed rate limits on `/auth/login`, `/auth/forgot-password`, `/auth/verify-email`, `/scans`, and `/payments/checkout`.
- **Medical Disclaimer Enforcement:** AI scan API responses include explicit disclaimer metadata; system never claims diagnostic authority.

## Phase 10 messaging

A valid current patient/doctor relationship is required for list, history, posting, attachment signing, room admission, receipts, peer presence and outgoing private socket data. The owning API instance reauthenticates each recipient. Database commits precede relay. See [chat security controls](CHAT_SECURITY.md).

## Phase 11 financial controls

Enforce an authenticated provider inquiry, immutable server price, verified callback, transaction locks and owner-scoped receipt access. Merchant-specific release checks remain pending. [Financial security](FINANCIAL_SECURITY.md) · [Webhook verification](PAYMENT_WEBHOOK_SECURITY.md).

## Subscription authorization

Paid access checks account, role, period and verification at request time. Ownership and clinical access are checked independently. Price proposals reset confirmation. A financial review is required for a refund or capture without activation. [Security controls](SUBSCRIPTION_SECURITY.md).

## Phase 13 financial boundaries

Enforce verified Pro ownership on doctor finance routes. Require current-password verification, encrypted IBAN storage and an unchanged destination reference for a batch. Administrator review, approval and dispatch have separate deny-by-default UUID grants. Disallow user-supplied amounts, paid overrides and unauthenticated transfer callbacks. Preserve immutable journal entries, case history and transactionally recorded decisions. [Bank controls](BANK_ACCOUNT_SECURITY.md) and [payout controls](PAYOUT_PROVIDER_INTEGRATION.md).

## Phase 14 notification privacy & device token controls

- **Privacy-Preserving Payloads:** Push notifications, emails, and realtime socket events use pre-approved EN/AR templates with strict parameter allowlists (`DISALLOWED_PARAM_KEYS` blocks medical diagnoses, predictions, confidence scores, raw chat message bodies, clinical notes, national IDs, IBANs, OTPs, JWTs, passwords, and presigned URLs).
- **Encrypted FCM Token Storage:** Device registration tokens are encrypted at rest with AES-256-GCM and indexed by SHA-256 `tokenHash`. API responses expose only a masked `tokenPreview` and never return plaintext FCM tokens.
- **Session Binding & Account Switching:** Device tokens are bound to the authenticated user and session (`sessionId`), atomically reassigned on account switch so prior users stop receiving pushes, and automatically deactivated on `POST /auth/logout`, `POST /auth/logout-all`, or permanent FCM invalid-token responses.
- **Mandatory Alerts Protection:** `security`, `payment`, and `verification` notifications cannot be disabled via `PUT /users/me/notification-preferences`; `securityAndPaymentAlerts` stays enforced `true`.
- **Realtime Isolation:** Socket.IO `/notifications` enforces JWT authentication, server-assigned `user:<userId>` rooms, and periodic session/status revalidation (revoked, suspended, or deleted sessions are disconnected). See [NOTIFICATION_PRIVACY.md](NOTIFICATION_PRIVACY.md).

## Phase 15 administrative RBAC, invitations, privacy & export security

- **Live Granular Permission Guard (`AdminPermissionsGuard`):** Evaluates `admin_role_assignments` live against PostgreSQL on every admin request. Role revocations take effect immediately without waiting for JWT expiration.
- **Anti-Escalation & Final-Admin Protection:** Administrators cannot self-assign roles, cannot delegate permissions outside their own scope, and cannot revoke or suspend the final active `super_admin` (enforced inside `Serializable` transactions).
- **Secure Invitations:** 32-byte cryptographically random tokens stored exclusively as SHA-256 hashes; single-use serializable acceptance; never emails plaintext passwords; never grants unrestricted `super_admin` unless explicitly delegated.
- **Medical & Financial Separation:** Operational/support administrators cannot access clinical notes, AI predictions, nail images, LiveKit video tokens, doctor identity documents, refunds, or settlements. Settlement approval/execution preserves independent `SETTLEMENT_REVIEWERS` / `SETTLEMENT_APPROVERS` / `SETTLEMENT_OPERATORS` UUID grants.
- **CSV Formula Injection & Audit Sanitization:** All CSV exports escape leading `=`, `+`, `-`, `@`, `\t`, `\r` characters, enforce bounded date/row limits, set `X-Content-Type-Options: nosniff` + `Cache-Control: private, no-store`, and emit audit logs. Audit log output redacts secrets, tokens, IBANs, presigned URLs, and PHI keys.
- **Admin MFA Production Blocker:** Administrator multi-factor authentication (TOTP/WebAuthn) is NOT yet implemented and is tracked as a mandatory production release blocker in [PRODUCTION_RELEASE_BLOCKERS.md](PRODUCTION_RELEASE_BLOCKERS.md). See [ADMIN_AUTHENTICATION_SECURITY.md](ADMIN_AUTHENTICATION_SECURITY.md).

## Phase 16 security hardening controls

- **Administrator TOTP MFA (`AdminMfaService`, `RecentMfaGuard`):** RFC 6238 HMAC-SHA1 TOTP with AES-256-GCM encrypted secrets, 8 SHA-256 hashed single-use recovery codes, monotonic `lastUsedStep` replay rejection (`409`), 5-attempt lockout, and Redis-backed step-up verification (`@RequireRecentMfa()`) on role changes, invitations, account suspension, refunds, settlement approval/payout, and financial exports. Set `ADMIN_MFA_REQUIRED=true` in production. See [ADMIN_MFA_SECURITY.md](ADMIN_MFA_SECURITY.md).
- **OAuth Recent Reauthentication (`TASK-04.3`):** Passwordless OAuth-only account deletion (`DELETE /api/v1/users/me`) rejects typed `"DELETE"` confirmation alone (`400`) and requires verified `reauthProvider` + `reauthIdToken` bound to the user's `oauth_accounts` subject with Redis replay protection.
- **Malware Scanning (`ClamAvMalwareScannerAdapter`):** Implements official ClamAV `INSTREAM` TCP protocol (`CLAMAV_HOST`, `CLAMAV_PORT`, `CLAMAV_TIMEOUT_MS`, `CLAMAV_MAX_BYTES`), detects the standard EICAR test signature, and fails closed (`503`) when configured and unavailable (`MALWARE_SCAN_FAIL_CLOSED=true`). See [MALWARE_SCANNER_INTEGRATION.md](MALWARE_SCANNER_INTEGRATION.md).
- **HTTP, CORS & Payload Hardening:** `helmet` enabled (`X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, production HSTS, `x-powered-by` disabled); explicit `256kb` JSON/urlencoded body limit mapped cleanly to HTTP `413 Payload Too Large`; production env validation rejects wildcard `*` CORS, default development database credentials, and `ADMIN_MFA_REQUIRED=false` (verified in Phase 17).
