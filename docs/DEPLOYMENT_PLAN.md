# Deployment Plan — Naillix Backend

---

## 1. Environments

| Environment | Purpose | Infrastructure |
| :--- | :--- | :--- |
| **Local Development** | Feature dev & debugging | Docker Compose (`postgres:16`, `redis:7`, `minio`, `mailpit`, `api`, `ai-service`) |
| **Staging** | QA, mobile/web integration, Paymob Sandbox | Single cloud VM or PaaS (Docker Compose / Railway / Render / ECS) + Managed Postgres/Redis + R2/S3 |
| **Production** | Live Patient/Doctor/Admin traffic | Containerized NestJS API (2+ replicas behind TLS Nginx/Cloudflare) + BullMQ Worker + FastAPI AI Service + Managed Postgres (PITR backups) + Managed Redis + Private S3/R2 |

---

## 2. CI/CD Pipeline (GitHub Actions)
1. **On Pull Request (`ci.yml`):**
   - Checkout -> Node 22 + Python 3.11 setup -> `npm ci` -> Lint (`eslint`) -> Typecheck (`tsc --noEmit`) -> `prisma generate` -> Unit & E2E tests (with Postgres 16 + Redis 7 service containers) -> `pytest` (`apps/ai-service`).
2. **On Merge to `main` (`cd.yml`):**
   - Build multi-stage Docker images (`naillix-api`, `naillix-ai-service`) -> Push to container registry (GHCR / ECR) -> Run `npx prisma migrate deploy` -> Rolling container restart -> Verify `/health/ready` returns `200 OK`.

---

## 3. Production Hardening Checklist
- **HTTPS/TLS:** Terminate TLS at Cloudflare / Nginx; enforce HSTS and strict CORS (`API_CORS_ORIGINS`).
- **Swagger:** Set `SWAGGER_ENABLED=false` in production (or restrict `/api/docs` behind VPN/basic auth).
- **Database Backups:** Automated daily encrypted PostgreSQL snapshots + Point-in-Time Recovery (PITR).
- **Process Separation:** Run BullMQ scheduled jobs (`settlements-payout`, `reminders-scheduler`) in a dedicated worker entrypoint or single-leader lock so cron jobs do not run twice across scaled API replicas.
- **Zero-Downtime Migrations:** Only run backward-compatible Prisma migrations before deploying new API containers.
