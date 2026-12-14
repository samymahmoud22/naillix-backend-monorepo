# Security Audit Report — Naillix Backend (Phase 16)

**Scope:** Authorized local security assessment and hardening of the Naillix NestJS API (`apps/api`, 143 Swagger paths / 159 operations), FastAPI AI inference service (`apps/ai-service`), PostgreSQL 16 schema (14 migrations), Redis 7 / BullMQ workers, Socket.IO gateways (`/chat`, `/notifications`), MinIO S3 storage, and Docker configurations.

## 1. Methodology & Tools Executed
- **Manual Source & Architecture Review:** Guards, RBAC, JWT/refresh rotation, OAuth verifiers, Prisma raw SQL queries, file upload & PDF/image pipelines, financial ledger immutability, WebSocket auth/revalidation, FastAPI auth & SSRF posture, Dockerfiles.
- **Automated Security Regression Testing:** Jest unit, PostgreSQL/Redis integration, Supertest E2E, two-process Redis Socket.IO test, FastAPI Pytest.
- **Executed Scanners:** `npm audit --json`, `npm audit --omit=dev`, local secret-hygiene regex scan (`SECRET_PATTERN_MATCHES=0` across all tracked source/docs/compose files).
- **Unavailable Local External Tools (Documented Honestly):** `semgrep`, `gitleaks`, `trivy`, `zap-cli`, and `pip-audit` were not installed on the local Windows host; no fabricated scan outputs are claimed.

## 2. Executive Summary
- **Confirmed High-Risk Findings Remediated in Phase 16:**
  1. **VULN-01 (High):** Administrator MFA implemented (`AdminMfaService`, RFC 6238 TOTP, AES-256-GCM secret encryption, 8 single-use SHA-256 recovery codes, replay rejection, `@RequireRecentMfa()`).
  2. **VULN-02 (High):** Passwordless OAuth account deletion (`TASK-04.3`) upgraded from typed `"DELETE"` to verified recent OAuth identity reauthentication with subject binding & replay protection.
  3. **VULN-03 (High):** Real `ClamAvMalwareScannerAdapter` (`INSTREAM` TCP + EICAR rejection + fail-closed `503`) wired to `MALWARE_SCANNER_PORT`.
- **Confirmed Medium-Risk Findings Remediated in Phase 16:**
  4. **VULN-04 (Medium):** `helmet` enabled (`X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, prod HSTS, `x-powered-by` disabled), 256kb JSON/urlencoded limit mapped cleanly to HTTP `413` in `GlobalHttpExceptionFilter`, and production wildcard CORS / default dev credential rejection added to `env.validation.ts`.
- **No Claim of Complete Security or Formal Regulatory Compliance:** Production release remains gated on external provider provisioning, ClamAV daemon deployment, clinical AI validation, and independent penetration testing (see [PRODUCTION_RELEASE_BLOCKERS.md](PRODUCTION_RELEASE_BLOCKERS.md)).
