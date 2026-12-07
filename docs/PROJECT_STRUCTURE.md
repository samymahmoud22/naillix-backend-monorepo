# Project Structure — Naillix Backend

Monorepo layout separating the NestJS API + Workers (`apps/api`) from the Python FastAPI AI Inference Service (`apps/ai-service`) and infrastructure configs.

```text
backend/
├── .github/
│   └── workflows/
│       ├── ci.yml                  # Lint, typecheck, unit/integration/e2e tests
│       └── cd.yml                  # Build Docker images & deploy
├── apps/
│   ├── api/                        # NestJS Modular Monolith
│   │   ├── prisma/
│   │   │   ├── schema.prisma       # PostgreSQL schema (22+ models)
│   │   │   ├── migrations/         # Versioned SQL migrations + partial indexes
│   │   │   └── seed.ts             # Synthetic seed data (plans, admin, demo doctors)
│   │   ├── src/
│   │   │   ├── main.ts             # App bootstrap, URI versioning (/api/v1), Swagger
│   │   │   ├── app.module.ts
│   │   │   ├── common/
│   │   │   │   ├── config/         # Typed env validation (Joi/Zod)
│   │   │   │   ├── decorators/     # @Roles, @CurrentUser, @RequireVerifiedDoctor
│   │   │   │   ├── filters/        # Global HttpExceptionFilter + Prisma error mapper
│   │   │   │   ├── guards/         # JwtAuthGuard, RolesGuard, PracticeGuard
│   │   │   │   ├── interceptors/   # AuditLogInterceptor, LoggingInterceptor
│   │   │   │   ├── prisma/         # PrismaService
│   │   │   │   ├── redis/          # RedisService & rate limiter
│   │   │   │   └── storage/        # S3 pre-signed URLs + sharp EXIF stripper
│   │   │   └── modules/
│   │   │       ├── auth/           # Login, Register, Google/Apple OAuth, OTP, Refresh Rotation
│   │   │       ├── users/          # Preferences, Delete Account (soft-delete + anonymize)
│   │   │       ├── patients/       # Patient profile & medical/inherited health info
│   │   │       ├── doctors/        # Directory, public profile, availability & pricing
│   │   │       ├── verification/   # Doctor 3-document upload & verification status
│   │   │       ├── scans/          # Nail scan upload, AI client, PDF report, history
│   │   │       ├── scan-reviews/   # Doctor pending scan queue, review & photo-retake request
│   │   │       ├── appointments/   # Slot calculation, booking holds, 409 reschedule, cancel
│   │   │       ├── consultations/  # Accept/decline, video token, consultation notes, ratings
│   │   │       ├── chat/           # Socket.IO gateway + REST conversations/messages
│   │   │       ├── payments/       # Paymob checkout, HMAC webhook, refunds
│   │   │       ├── subscriptions/  # Plans, Naillix Plus/Pro lifecycle, card update
│   │   │       ├── billing/        # Billing history & invoice generation
│   │   │       ├── settlements/    # Doctor earnings & Tuesday payout batch jobs
│   │   │       ├── notifications/  # In-app feed, FCM push, email dispatch, preferences
│   │   │       ├── admin/          # Dashboard KPIs, payments/refunds, doctor approval, accounts
│   │   │       └── health/         # /health/live & /health/ready
│   │   ├── test/                   # Jest E2E & integration suites (Supertest + synthetic fixtures)
│   │   ├── Dockerfile
│   │   ├── package.json
│   │   └── tsconfig.json
│   │
│   └── ai-service/                 # Python FastAPI AI Inference Microservice
│       ├── app/
│       │   ├── main.py             # FastAPI app (/infer, /health)
│       │   ├── quality_gate.py     # OpenCV blur, brightness, framing validation
│       │   ├── inference.py        # Nail condition model runner + disclaimer metadata
│       │   └── schemas.py          # Pydantic request/response contracts
│       ├── tests/                  # Pytest unit tests with synthetic test images
│       ├── Dockerfile
│       └── requirements.txt
│
├── docker-compose.yml              # Local dev: Postgres, Redis, MinIO, Mailpit, API, AI-Service
├── docker-compose.prod.yml         # Production container orchestration
├── docs/                           # Architecture, Schema, API, Tasks & Security docs
├── figma_extracted/                # Extracted Figma JSON audit artifacts
└── scripts/
    └── extract-figma.js
```
