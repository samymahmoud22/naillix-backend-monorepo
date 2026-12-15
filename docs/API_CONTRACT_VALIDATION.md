# API Contract Validation — Phase 17

- **OpenAPI Artifact Exported:** `docs/openapi-v1.json` generated directly from the live built NestJS API (`GET /api/docs-json`).
- **Verified Counts:** **143 Swagger paths** and **159 API operations** under `/api/v1`.
- **Contract Checks Verified:**
  - Global `ValidationPipe(whitelist: true, forbidNonWhitelisted: true, transform: true)` enforced across all DTOs.
  - Consistent HTTP error envelope (`statusCode`, `errorCode`, `message`, `timestamp`, `path`, `requestId`) including clean `413 Payload Too Large` on >256kb JSON payloads.
  - Decimal monetary amounts formatted as exact 2-decimal EGP strings (`"300.00"`) or integer minor units; UTC ISO-8601 timestamps throughout.
  - `Cache-Control: private, no-store` enforced on all `/admin`, `/notifications`, `/conversations`, `/payments`, `/billing`, `/subscriptions`, and `/doctors/me` routes.
  - Flutter client integration guides (`PAYMENT_FLUTTER_INTEGRATION.md`, `NOTIFICATION_FLUTTER_INTEGRATION.md`, `ADMIN_FRONTEND_INTEGRATION.md`) align with exported paths and schemas.
