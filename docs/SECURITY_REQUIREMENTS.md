# Security Requirements — Naillix (Second-Pass Audited)

## 1. Authentication, OAuth & Session Security
- **Password Hashing:** Argon2id (`memoryCost >= 64MB`, `timeCost >= 3`) with `password_history` enforcement so reset/changed passwords cannot reuse previous passwords.
- **OTP Hardening:** 6-digit OTPs hashed in `otp_codes`, 10-minute TTL, max 5 failed attempts per code, rate-limited resend cooldown (e.g., 60s).
- **OAuth Verification:** Verify Google ID tokens and Apple Identity tokens server-side using official JWKS endpoints before creating/linking `oauth_accounts`.
- **JWT & Refresh Rotation:** Short-lived JWT access tokens (15 min); refresh tokens stored hashed in `refresh_tokens` with automatic rotation and reuse detection.
- **Account Deletion (`DELETE /users/me`):** Requires re-authentication with `currentPassword` (or recent OAuth re-auth), revokes all sessions/tokens immediately, and anonymizes PII while preserving legally required financial/payment ledger integrity.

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
- **Encryption:** TLS 1.2+ in transit; AES-256 server-side encryption (SSE-S3 / KMS) at rest for nail scan photos, doctor licenses, National IDs, and specialty certificates.
- **Private Bucket Policy:** Zero public read access on S3 buckets; all downloads use short-lived (e.g., 5-minute) pre-signed URLs after authorization verification.
- **Upload Validation:** Check magic bytes (JPG/PNG for scans & ID; PDF for medical license/certificates), enforce max 10 MB per file, strip EXIF/GPS metadata from uploaded nail photos, and scan uploads for malware if required.

## 4. Payment & Paymob Security
- **HMAC Webhook Validation:** Every `POST /payments/paymob/webhook` must verify Paymob's HMAC-SHA512 signature using the secret key in constant time before processing.
- **Idempotency & Amount Verification:** Deduplicate by `provider_txn_id` and verify `amount_cents` matches the server-side `payments.amount_egp` record (never trust client-submitted prices).
- **PCI-DSS Scope Reduction:** Never store raw card PAN, CVV, or wallet PINs; store only Paymob tokenized card references (`paymob_token`, `last4`, `expiry`).
- **Bank IBAN Protection:** Encrypt `doctor_profiles.payout_bank_iban_enc` at the application layer (AES-256-GCM) using a dedicated KMS/env key.

## 5. API Hardening & Compliance
- **Rate Limiting:** Redis-backed rate limits on `/auth/login`, `/auth/forgot-password`, `/auth/verify-email`, `/scans`, and `/payments/checkout`.
- **Medical Disclaimer Enforcement:** AI scan API responses include explicit disclaimer metadata; system never claims diagnostic authority.

