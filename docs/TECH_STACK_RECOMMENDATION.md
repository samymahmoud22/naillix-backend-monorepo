# Tech Stack Recommendation — Naillix Backend

## 1. Core API Server
- **Recommended:** **Node.js 22+ with TypeScript & NestJS** (Modular Monolith)
  - *Why:* Strong TypeScript type safety across DTO validation, Prisma/TypeORM models, WebSocket gateway (Socket.IO), and BullMQ background workers; shares types cleanly if the web frontend is Next.js/React.
  - *Alternative:* **Python 3.12 + FastAPI** (if the team prefers a single language for both API and AI model serving; note that real-time WebSockets + background job ergonomics are slightly more cohesive in NestJS + BullMQ).

## 2. Database & Caching
- **Primary Database:** **PostgreSQL 16+**
  - *Why:* ACID transactions, partial unique indexes (critical for preventing consultation double-booking), JSONB for AI findings/symptoms, and strong relational integrity for payments/settlements.
- **ORM / Query Layer:** **Prisma** or **Drizzle ORM** (with raw SQL migrations for partial unique indexes and check constraints).
- **Cache, Sessions & Pub/Sub:** **Redis 7+**
  - *Why:* Refresh token revocation list, OTP rate limiting, Socket.IO multi-instance adapter, and **BullMQ** job queues (payment hold timeouts, Tuesday settlement batches, email/push dispatch).

## 3. AI Inference Service
- **Recommended:** **Python 3.11+ FastAPI Microservice** (PyTorch / ONNX Runtime)
  - *Why:* Decouples GPU/CPU-intensive nail image quality assessment (OpenCV blur/brightness/framing) and classification inference from the main I/O API server. Communicates over internal private HTTP/gRPC with API key/mTLS.

## 4. Object Storage & PDF Generation
- **Object Storage:** **AWS S3** or **Cloudflare R2** (MinIO for local Docker dev) — private buckets with pre-signed URLs for nail photos, doctor licenses/IDs, and chat attachments.
- **Image Sanitization:** `sharp` (Node.js) to strip EXIF/GPS metadata and validate dimensions/format before storage.
- **PDF Generation:** `PDFKit` or `Puppeteer` / headless Chromium for downloadable AI Scan Reports and Subscription Invoices (`NLX-2026-1127`).

## 5. Real-Time & Video
- **Chat & Presence:** **Socket.IO** with Redis Adapter.
- **Telehealth Video:** **LiveKit** (open-source WebRTC SFU, self-hostable or LiveKit Cloud) or **Agora**.
