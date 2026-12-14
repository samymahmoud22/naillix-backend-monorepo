# Threat Model (STRIDE) — Naillix Backend

## 1. Critical Assets & Trust Boundaries

```mermaid
flowchart LR
  Client["Flutter Mobile / Web Admin<br/>(Untrusted Network)"] -->|HTTPS / WSS| API["NestJS API (/api/v1, /chat, /notifications)"]
  Paymob["Paymob Webhooks<br/>(External Signed)"] -->|HMAC-SHA512| API
  LiveKit["LiveKit Webhooks<br/>(Signed JWT)"] -->|Webhook| API
  API --> PG["PostgreSQL 16<br/>(PHI, Financial Ledger, Auth)"]
  API --> Redis["Redis 7 / BullMQ<br/>(Sessions, Rate Limits, Queues)"]
  API --> S3["Private MinIO/S3<br/>(Nail Images, ID Docs, PDFs)"]
  API -->|Internal API Key| AI["FastAPI AI Service<br/>(border95 Model)"]
  API -->|INSTREAM TCP| AV["ClamAV clamd"]
```

## 2. STRIDE Threat Matrix

| Category | Threat Scenario | Existing / Phase 16 Mitigation | Residual Risk / Blocker |
|---|---|---|---|
| **Spoofing** | Stolen JWT / forged webhook / OAuth takeover | HS256 issuer/aud/exp + Redis revocation; Paymob HMAC-SHA512 timing-safe verify; Admin TOTP MFA + step-up; OAuth re-auth (`TASK-04.3`) | Live Google/Apple OAuth & Paymob merchant keys pending (`BLK-01/02/11`) |
| **Tampering** | Ledger mutation, price tampering, mass assignment, CSV formula injection | DB-enforced immutable `finance_entries`; server-side pricing; `ValidationPipe(whitelist, forbidNonWhitelisted)`; `sanitizeCsvCell` | Production least-privilege DB role setup in Phase 18 |
| **Repudiation** | Unaudited admin mutations, verification doc reads, refunds, exports | Transactional `audit_logs`, `account_status_history`, immutable `finance_entries` | Centralized SIEM log shipping in Phase 18 |
| **Information Disclosure** | PHI in push/audit/admin views, public S3 bucket, IBAN/token leak | `DISALLOWED_PARAM_KEYS`; AES-256-GCM bank/FCM/MFA secrets; private S3 deny-public policy; non-clinical admin DTOs; `Cache-Control: private, no-store` | Short-lived presigned URLs cannot be individually revoked once issued (TTL capped at 60–300s) |
| **Denial of Service** | Brute-force auth, huge JSON payloads, decompression bombs, unbounded exports | Redis `AuthRateLimitGuard`; 256kb JSON limit (`413`); Sharp `limitInputPixels: 40M`; bounded date windows (`<=366d`) & export row caps (`<=5000`) | Full load/DDoS testing in Phase 17 & WAF/CDN in Phase 18 |
| **Elevation of Privilege** | IDOR/BOLA, self-role escalation, unverified doctor booking, support admin approving refunds | Deny-by-default guard chain (`JwtAuthGuard` -> `RolesGuard` -> `AdminPermissionsGuard` -> `RecentMfaGuard` -> `VerifiedDoctorGuard` -> `ActiveSubscriptionGuard`); live DB permission checks | Independent external penetration test prior to launch |
