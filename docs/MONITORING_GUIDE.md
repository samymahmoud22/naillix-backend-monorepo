# Naillix Backend — Monitoring & Observability Guide

## 1. Health Endpoints

- `GET /api/v1/health/live` (Public via `/healthz`): Process liveness.
- `GET /api/v1/health/ready` (Internal): Verifies PostgreSQL (`SELECT 1`) and Redis (`PING`).
- `GET /api/v1/admin/system/health` (Admin RBAC): Aggregated platform health, queue depths, and dependency status.
- `GET http://ai-service:8000/ready` (Private mesh): Confirms verified `border95-70c1decfd5ae` model is loaded.

## 2. Structured Logging

- NestJS uses `nestjs-pino` structured JSON logs with `X-Request-Id` correlation.
- Sensitive fields (`authorization`, `password`, `refreshToken`, `otp`, `iban`, clinical notes, medical images) are redacted and never logged.

## 3. Recommended Production Alerts

| Metric / Signal | Warning | Critical |
| :--- | :--- | :--- |
| HTTP 5xx error rate | > 1% for 5 min | > 5% for 2 min |
| API p95 latency | > 400 ms | > 1,000 ms |
| `/api/v1/health/ready` failure | 1 probe | 2 consecutive probes |
| BullMQ failed jobs (`notifications` / `scans`) | > 10 / 15 min | > 50 / 15 min |
| ClamAV unavailable (`MALWARE_SCAN_ENABLED=true`) | Immediate | Immediate (uploads fail closed) |
| Payment webhook HMAC mismatch / reconciliation queue | > 0 | Immediate finance review |
| PostgreSQL connections / disk usage | > 75% | > 90% |
