# OWASP API Security Top 10 (2023) & ASVS Review — Naillix Backend

Reference: https://owasp.org/API-Security/editions/2023/en/0x11-t10/

| OWASP API Risk | Verification & Controls in Naillix | Status |
|---|---|---|
| **API1: Broken Object Level Authorization (BOLA)** | Every user/patient/doctor/scan/consultation/chat/payment/notification/device query scopes by `currentUser.id` or `AuthorizationPolicyService`; E2E suites verify cross-user `403`/`404`. | Mitigated & Tested |
| **API2: Broken Authentication** | Argon2id, HS256 JWT + `iss`/`aud`/`exp`, refresh token rotation with family revocation on reuse, Redis revocation, Admin TOTP MFA + recovery codes + step-up (`RecentMfaGuard`), OAuth re-auth (`TASK-04.3`). | Mitigated & Tested |
| **API3: Broken Object Property Level Authorization** | Global `ValidationPipe(whitelist: true, forbidNonWhitelisted: true)`, explicit Prisma `select` projections, explicit response DTOs; admin patient/scan/consultation views omit PHI & clinical notes. | Mitigated & Tested |
| **API4: Unrestricted Resource Consumption** | Redis `AuthRateLimitGuard`, `256kb` JSON body cap (`413`), Sharp `40M` pixel limit, `10 MiB` upload caps, bounded date windows (`<=366d`), bounded pagination (`<=100`), bounded CSV export rows (`<=5000`). | Mitigated & Tested |
| **API5: Broken Function Level Authorization** | Global deny-by-default `JwtAuthGuard` -> `RolesGuard` -> `AdminPermissionsGuard` (live DB) -> `RecentMfaGuard` -> `VerifiedDoctorGuard` -> `ActiveSubscriptionGuard` + `FinancePermissions` UUID separation. | Mitigated & Tested |
| **API6: Unrestricted Access to Sensitive Business Flows** | Booking concurrency partial unique index; single-use invitation & recovery tokens; idempotent payment/refund/settlement/notification keys. | Mitigated & Tested |
| **API7: Server Side Request Forgery (SSRF)** | FastAPI `/infer` accepts raw uploaded bytes only (no external URL fetching); OAuth JWKS URLs come strictly from validated server env config; presigned S3 URLs generated server-side only. | Mitigated |
| **API8: Security Misconfiguration** | `helmet` headers enabled, `x-powered-by` disabled, `Cache-Control: private, no-store` on sensitive routes, production `env.validation.ts` rejects wildcard CORS & default dev DB passwords. | Mitigated & Tested |
| **API9: Improper Inventory Management** | Single versioned prefix `/api/v1`, Swagger OpenAPI (`143` paths / `159` operations) disabled by default in production (`SWAGGER_ENABLED`). | Mitigated |
| **API10: Unsafe Consumption of APIs** | Paymob callbacks verified via timing-safe HMAC-SHA512 + server inquiry; LiveKit webhooks verified via signed JWT; ClamAV `INSTREAM` fails closed (`503`) on timeout/error. | Mitigated (External live keys pending) |

> **Compliance Notice:** This engineering review aligns with OWASP API Security Top 10 and ASVS practices; it does not constitute formal HIPAA, GDPR, PCI-DSS, or ISO 27001 certification.
