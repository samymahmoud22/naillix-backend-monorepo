# Naillix Backend Monorepo

Backend monorepo for **Naillix** — a nail-health platform connecting **Patients**, **Verified Doctors**, and **Administrators** with AI-assisted nail image guidance, telehealth video/chat consultations, clinic visit booking, and Paymob payments.

> **Medical Disclaimer:** AI-generated scan outputs are informational guidance only and do not constitute or replace a professional medical diagnosis.

---

## 1. Architecture & Tech Stack

| Layer | Technology |
| :--- | :--- |
| **Core Backend API** | NestJS 11 + TypeScript (Strict Mode) — Modular Monolith (`apps/api`) |
| **AI Inference Service** | Python 3.12+ + FastAPI (`apps/ai-service`) |
| **Database & ORM** | PostgreSQL 16 + Prisma ORM 6 (27 models, partial indexes, ACID tx) |
| **Authentication & Security** | Argon2id, HS256 JWT + Refresh Token Rotation, Email OTP (Mailpit), RS256 OAuth JWKS, Deny-by-Default RBAC |
| **Cache, Rate Limits & Jobs** | Redis 7 and BullMQ for asynchronous nail scans |
| **Object Storage** | Private S3-compatible bucket (MinIO in local dev / AWS S3 or Cloudflare R2 in prod) |
| **Payments** | Paymob (Bank Card, Mobile Wallets, Kiosk/Installments) *(Phase 11)* |
| **Notifications** | Firebase Cloud Messaging (FCM) + Transactional Email (Mailpit in local dev) |
| **API Docs & Testing** | OpenAPI / Swagger (`/api/docs`), Jest, Supertest, Pytest |

---

## 2. Monorepo Structure

```text
backend/
├── apps/
│   ├── api/                 # NestJS Modular Monolith (/api/v1)
│   └── ai-service/          # Private Python FastAPI inference service
├── docs/                    # 19+ Architecture, Schema, API, Security & Phase reports
├── scripts/                 # Developer utility scripts (Figma extraction)
├── docker-compose.yml       # Local dev stack (Postgres 16, Redis 7, MinIO, Mailpit, AI, API)
├── .env.example             # Environment variable template (no real credentials)
└── package.json             # Root npm workspace scripts
```

---

## 3. Prerequisites

- **Node.js** `>= 22.0.0` & **npm** `>= 10.0.0`
- **Python** `>= 3.11` (for local `apps/ai-service` execution outside Docker)
- **Docker** & **Docker Compose** (for running PostgreSQL, Redis, MinIO, Mailpit, and containerized services)
- **Git**

---

## 4. Quick Start (Local Development)

### 4.1 Environment Configuration
```powershell
Copy-Item .env.example .env
```
Review `.env` and customize local passwords/ports if needed. Never commit `.env` or real credentials.

### 4.2 Database Migrations, Seed & Run NestJS API (`apps/api`)
```powershell
npm install
docker compose up -d postgres redis mailpit minio
npm run prisma:migrate:deploy
npm run prisma:seed
npm run start:dev
```
- **Base API Prefix:** `http://localhost:3000/api/v1`
- **Liveness Probe:** `http://localhost:3000/api/v1/health/live`
- **Readiness Probe (Postgres + Redis + Storage):** `http://localhost:3000/api/v1/health/ready?verbose=true`
- **Swagger OpenAPI UI (41 paths):** `http://localhost:3000/api/docs`
- **Mailpit Web UI (Local OTP Emails):** `http://localhost:8025`

### 4.3 Run FastAPI AI Service (`apps/ai-service`) Locally
```powershell
cd apps/ai-service
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements-model.txt
python -m uvicorn app.main:app --env-file ../../.env --host 127.0.0.1 --port 8000
```
- **AI Health Endpoint:** `http://localhost:8000/health`
- **AI readiness** — `http://localhost:8000/ready`. Real inference requires a verified model bundle, runtime dependencies and a shared service key. See [AI service setup](docs/AI_SERVICE_ARCHITECTURE.md).
- **Patient scan API** — [Upload, history, permissions and manual testing](docs/AI_SCANNING_MODULE.md). See the [Phase 07 validation report](docs/PHASE_07_REPORT.md).
- **Clinic and video bookings** — [Appointment API](docs/APPOINTMENTS_MODULE.md), [synthetic walkthrough](docs/BOOKING_FLOW.md) and [Phase 08 test results](docs/PHASE_08_REPORT.md).
- **Consultation care** — [Clinical API and notes](docs/CONSULTATIONS_MODULE.md), [local two-client media verification](docs/VIDEO_PROVIDER_INTEGRATION.md) and [Phase 09 report](docs/PHASE_09_REPORT.md).

### 4.4 Run Full Local Infrastructure via Docker Compose
```powershell
docker compose up -d --build
```
Services exposed locally:
- **NestJS API:** `http://localhost:3000/api/v1`
- **FastAPI AI Service:** `http://localhost:8000/health`
- **PostgreSQL 16:** `localhost:5432`
- **Redis 7:** `localhost:6379`
- **MinIO S3 API / Console:** `http://localhost:9000` / `http://localhost:9001`
- **Mailpit SMTP / Web UI:** `localhost:1025` / `http://localhost:8025`

---

## 5. Quality Gates & Testing

Run from the repository root:

```powershell
# Lint (ESLint + Prettier check)
npm run lint
npm run format:check

# Strict TypeScript check
npm run typecheck

# Production build
npm run build

# Unit tests & coverage
npm test
npm run test:cov

# PostgreSQL & MinIO Storage Integration tests (runs against isolated naillix_test & TEST_S3_BUCKET)
npm run test:int

# End-to-End tests (Supertest + isolated naillix_test + Redis DB 1 + TEST_S3_BUCKET + Mailpit)
npm run test:e2e
```

For `apps/ai-service`:
```powershell
cd apps/ai-service
.\.venv\Scripts\python -m pytest
```

> **Test Data Privacy Rule:** All unit, integration, and E2E tests strictly use synthetic/anonymized fixtures. Never use real patient images or personal health information.

---

## 6. Documentation Index (`docs/`)

- [FINAL_ARCHITECTURE.md](./docs/FINAL_ARCHITECTURE.md) — Complete 22-point engineering architecture
- [PROJECT_STRUCTURE.md](./docs/PROJECT_STRUCTURE.md) — Monorepo layout & module boundaries
- [DATABASE_SCHEMA.md](./docs/DATABASE_SCHEMA.md) & [DATABASE_ERD.md](./docs/DATABASE_ERD.md) — PostgreSQL 16 relational schema, ERD & partial indexes
- [API_ENDPOINTS.md](./docs/API_ENDPOINTS.md) — `/api/v1` REST endpoint specification
- [AUTHENTICATION_FLOW.md](./docs/AUTHENTICATION_FLOW.md) & [AUTHENTICATION_SECURITY.md](./docs/AUTHENTICATION_SECURITY.md) — Phase 03 Auth, OTP, Refresh Rotation, OAuth & RBAC
- [USERS_MODULE.md](./docs/USERS_MODULE.md) & [RBAC_PERMISSIONS_MATRIX.md](./docs/RBAC_PERMISSIONS_MATRIX.md) — Phase 04 Users, Preferences, Account Deletion & Permissions Matrix
- [PATIENTS_MODULE.md](./docs/PATIENTS_MODULE.md), [DOCTORS_MODULE.md](./docs/DOCTORS_MODULE.md) & [FILE_STORAGE.md](./docs/FILE_STORAGE.md) — Phase 05 Patients, Doctors Directory/Availability & Private MinIO/S3 Storage
- [DOCTOR_VERIFICATION_MODULE.md](./docs/DOCTOR_VERIFICATION_MODULE.md), [DOCTOR_VERIFICATION_FLOW.md](./docs/DOCTOR_VERIFICATION_FLOW.md) & [VERIFICATION_DOCUMENT_SECURITY.md](./docs/VERIFICATION_DOCUMENT_SECURITY.md) — Phase 06 Doctor Verification, Document Security & Admin Review
- [SECURITY_REQUIREMENTS.md](./docs/SECURITY_REQUIREMENTS.md) — RBAC, token rotation, EXIF stripping, Paymob HMAC
- [ARCHITECTURE_DECISIONS.md](./docs/ARCHITECTURE_DECISIONS.md) — ADRs & `[PENDING]` business decisions
- [IMPLEMENTATION_TASKS.md](./docs/IMPLEMENTATION_TASKS.md) — 18-phase implementation backlog
- [ENVIRONMENT_VARIABLES.md](./docs/ENVIRONMENT_VARIABLES.md) — Environment variable reference
- [TESTING_STRATEGY.md](./docs/TESTING_STRATEGY.md) — Testing pyramid & CI gates
- [DEPLOYMENT_PLAN.md](./docs/DEPLOYMENT_PLAN.md) — Staging/production deployment & GitHub Actions

## Phase 10 private conversations

Patients and assigned doctors can exchange text and private images during an eligible paid consultation. Start with the [chat REST guide](docs/CHAT_MODULE.md), [socket contract](docs/WEBSOCKET_EVENTS.md) and [local verification report](docs/PHASE_10_REPORT.md).

## Payments and billing

Phase 11 adds consultation checkout, signed Paymob callbacks, payment reconciliation, administrative sandbox refunds and owner-scoped receipts. Merchant acceptance is `PENDING_CONFIGURATION`. [Payment API](docs/PAYMENTS_MODULE.md) · [Flutter integration](docs/PAYMENT_FLUTTER_INTEGRATION.md) · [Phase 11 report](docs/PHASE_11_REPORT.md).

## Subscriptions and entitlements

The Phase 12 API supports manual Plus and Pro purchases, renewals, cancellation through the paid end and shared access checks. Merchant acceptance is PENDING_CONFIGURATION and seeded prices await approval. [API guide](docs/SUBSCRIPTIONS_MODULE.md) · [Access matrix](docs/ENTITLEMENT_PERMISSIONS_MATRIX.md) · [Phase 12 verification](docs/PHASE_12_REPORT.md).

## Doctor earnings and settlements

Phase 13 adds verified consultation accruals, a protected EGP journal, encrypted bank references, financial reporting and weekly settlement preparation. Commission approval and cutoff are unset. External payouts remain PENDING_PROVIDER_CONFIGURATION. Paymob collection acceptance remains PENDING_CONFIGURATION. See the [implementation report](docs/PHASE_13_REPORT.md), [financial API](docs/DOCTOR_SETTLEMENTS_MODULE.md) and [ledger invariants](docs/FINANCIAL_LEDGER_ARCHITECTURE.md).

## Notifications and background delivery

Phase 14 adds centralized in-app notifications, encrypted FCM device registration, bilingual (`en`/`ar`) privacy-preserving templates, BullMQ background delivery and crash reconciliation, Mailpit-verified transactional emails, and `/notifications` Socket.IO real-time updates (112 Swagger paths, 127 operations). Live Firebase Cloud Messaging push delivery remains `PENDING_CONFIGURATION`, and appointment/subscription reminder intervals are disabled by default pending product approval. See [Phase 14 report](docs/PHASE_14_REPORT.md), [Notifications API](docs/NOTIFICATIONS_MODULE.md), [Firebase FCM integration](docs/FIREBASE_FCM_INTEGRATION.md), and [Flutter integration](docs/NOTIFICATION_FLUTTER_INTEGRATION.md).

## Admin dashboard backend

Phase 15 adds centralized platform administration (`AdminModule`) with 8 least-privilege system roles, live PostgreSQL `AdminPermissionsGuard` enforcement across all new and existing `/api/v1/admin/*` endpoints, single-use hashed admin/doctor invitations, operational & verified financial dashboards, non-clinical patient management, atomic account suspension with session/device revocation, sanitized immutable audit logs, and formula-injection-safe CSV exports (137 Swagger paths, 153 operations). Admin MFA and external provider activations remain tracked in [Production Release Blockers](docs/PRODUCTION_RELEASE_BLOCKERS.md). See [Phase 15 report](docs/PHASE_15_REPORT.md), [Admin API](docs/ADMIN_MODULE.md), and [Admin Permissions Matrix](docs/ADMIN_PERMISSIONS_MATRIX.md).

## Security hardening & vulnerability assessment

Phase 16 adds Helmet HTTP security headers, explicit `256kb` JSON payload limits (`413`), production CORS/credential validation, RFC 6238 Administrator TOTP MFA with AES-256-GCM secret storage, 8 single-use recovery codes, and `@RequireRecentMfa()` step-up enforcement (`/api/v1/admin/mfa/*`; 143 Swagger paths, 159 operations), verified OAuth recent reauthentication for passwordless account deletion (`TASK-04.3`), and a ClamAV `INSTREAM` + EICAR fail-closed malware scanner adapter. See [Phase 16 report](docs/PHASE_16_REPORT.md), [Security Audit Report](docs/SECURITY_AUDIT_REPORT.md), [Vulnerability Register](docs/VULNERABILITY_REGISTER.md), and [Production Release Blockers](docs/PRODUCTION_RELEASE_BLOCKERS.md).

## Comprehensive testing, performance & release validation

Phase 17 verifies 341 distinct passing automated tests (150 unit, 92 integration, 80 E2E verified twice consecutively, 19 FastAPI pytest), 10/25/50-client booking concurrency, 20x financial concurrency & append-only ledger enforcement, PostgreSQL `EXPLAIN ANALYZE` query plans, local HTTP baseline/spike (`664–757 RPS`) & Socket.IO load, live OpenAPI contract export ([openapi-v1.json](docs/openapi-v1.json)), and isolated PostgreSQL backup/restore parity. See [Phase 17 report](docs/PHASE_17_REPORT.md), [Performance Test Report](docs/PERFORMANCE_TEST_REPORT.md), and [Release Validation Matrix](docs/RELEASE_VALIDATION_MATRIX.md).
