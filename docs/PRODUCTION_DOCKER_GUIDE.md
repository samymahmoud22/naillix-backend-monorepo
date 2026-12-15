# Naillix Backend — Production Docker Guide

## 1. Container Artifacts

| File | Purpose |
| :--- | :--- |
| `apps/api/Dockerfile` | Multi-stage `node:22-alpine` build, Prisma Client generation, `npm prune --omit=dev`, non-root user `naillix`, `/api/v1/health/live` healthcheck |
| `apps/ai-service/Dockerfile` | `python:3.12-slim` non-root runtime (`naillix`), selectable `AI_REQUIREMENTS` (`requirements.txt` vs `requirements-model.txt`), `/health` healthcheck |
| `docker-compose.prod.yml` | Production-like topology with `public_edge` + `private_mesh`, Nginx, API, FastAPI AI (`AI_MODEL_DIR=/models`), ClamAV `1.4`, PostgreSQL 16, Redis 7 |
| `docker-compose.model.yml` | Local overlay binding verified `border95-70c1decfd5ae` model directory read-only to `/models` with `AI_MODEL_DIR=/models` |
| `.dockerignore` | Excludes `.git`, `.env*`, `node_modules`, `figma*`, `docs`, dumps, and logs from build contexts |

## 2. Hardening Controls

- All application containers run as non-root (`naillix`).
- `security_opt: ["no-new-privileges:true"]` on all services; `cap_drop: ["ALL"]` on `api` and `ai-service`; `read_only: true` + `tmpfs` on `nginx`.
- Explicit CPU and memory resource limits defined under `deploy.resources.limits`.
- Database (`postgres`) and cache (`redis`) are bound exclusively to `private_mesh` (`internal: true`).
- `ai-service` mounts the verified model directory read-only (`read_only: true`, `create_host_path: false`) and sets `AI_MODEL_DIR=/models`.
- `clamav` (`clamav/clamav:1.4`) runs `clamdcheck.sh` healthcheck and exposes TCP port `3310` strictly on `private_mesh`.

## 3. Validation Status

- `docker compose -f docker-compose.prod.yml config -q` validated with exit code `0`.
- **Local Host Docker Hub TLS Constraint:** On the local Windows development workstation, pulling uncached base images from `auth.docker.io` (`python:3.12-slim`, `clamav/clamav:1.4`, scanner images) fails with `x509: certificate signed by unknown authority` due to local TLS interception. Full image rebuilds of `requirements-model.txt` and live `clamav/clamav:1.4` startup are therefore scheduled for CI/staging Linux runners (`PENDING_INFRASTRUCTURE_VERIFICATION`).
