# Naillix Backend — Final Security Report

## 1. Verified Security Controls

- **Authentication & Sessions:** Argon2id password hashing, 15m JWT access tokens, rotating refresh tokens with reuse detection & family revocation, Redis-backed JTI blacklist, brute-force & OTP rate limiting, OAuth recent reauthentication for account deletion (`TASK-04.3`).
- **Authorization & RBAC:** Deny-by-default global `JwtAuthGuard` + `RolesGuard`, 8 admin roles / 26 granular permissions, mandatory production Admin TOTP MFA (`ADMIN_MFA_REQUIRED=true`), `RecentMfaGuard` step-up on sensitive admin mutations, explicit clinical scope (`ScanAccess.scope`) for doctor scan access and `TASK-07.2` scan reviews.
- **HTTP & Upload Hardening:** `helmet` security headers, 15 MiB Nginx body cap, `413 Payload Too Large` handler, magic-byte validation, EXIF/GPS stripping (`sharp`), private S3/MinIO buckets with short-lived presigned URLs, fail-closed ClamAV `INSTREAM` adapter.
- **Cryptography & Ledger:** Dedicated AES-256-GCM encryption for Admin TOTP secrets, doctor bank IBANs, and FCM device tokens; append-only PostgreSQL trigger on `finance_entries`.
- **Privacy:** Privacy-preserving notification templates (49 templates, zero clinical notes/diagnoses/IBANs in push/email), structured log redaction.

## 2. Dependency & Scanner Status

| Scanner / Check | Status | Result |
| :--- | :--- | :--- |
| `npm audit --omit=dev` | **EXECUTED LOCALLY** | **0 vulnerabilities** |
| `npm audit --audit-level=high` | **EXECUTED LOCALLY** | **0 high / 0 critical** (21 moderate dev-only in Jest/`@nestjs/cli`) |
| `pip-audit` | Wired in `.github/workflows/security.yml` | `PENDING_CI_EXECUTION` |
| Gitleaks | Wired in `.github/workflows/security.yml` | `PENDING_CI_EXECUTION` |
| Semgrep SAST | Wired in `.github/workflows/security.yml` | `PENDING_CI_EXECUTION` |
| Trivy FS & Image | Wired in `.github/workflows/security.yml` | `PENDING_CI_EXECUTION` |
| Live `clamav/clamav:1.4` Engine | Wired in `docker-compose.prod.yml` | `PENDING_INFRASTRUCTURE_VERIFICATION` (local Docker Hub TLS interception) |
