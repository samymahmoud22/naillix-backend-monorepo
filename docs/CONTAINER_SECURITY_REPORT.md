# Container & Docker Security Report — Naillix

## 1. Reviewed Files
- `apps/api/Dockerfile`: Multi-stage build (`node:22-alpine`), prunes dev dependencies (`npm prune --omit=dev`), runs as non-root `naillix` user, includes `HEALTHCHECK` against `/api/v1/health/live`, no secrets baked in.
- `apps/ai-service/Dockerfile`: Minimal `python:3.12-slim`, runs as non-root `naillix` user, includes `HEALTHCHECK` against `/health`, read-only model bind mount in `docker-compose.model.yml`.
- `docker-compose.yml`: Local development stack (PostgreSQL 16, Redis 7, MinIO, Mailpit).

## 2. Findings & Phase 18 Hardening Actions
- **Image Digest Pinning (`VULN-06`):** `node:22-alpine`, `python:3.12-slim`, and MinIO (`:latest`) use mutable tags. Pin immutable `@sha256:...` digests in `docker-compose.prod.yml` (Phase 18).
- **Container Runtime Hardening (Phase 18):** Add `read_only: true`, `cap_drop: [ALL]`, `security_opt: [no-new-privileges:true]`, memory/CPU limits, and isolated internal Docker network so PostgreSQL, Redis, FastAPI, and ClamAV are never exposed to the public internet.
- **Scanner Availability Note:** `trivy` was not installed on the local Windows host; container image CVE scanning must run in GitHub Actions CI in Phase 18 before pushing production images. No container is claimed vulnerability-free.
