# Naillix Backend — Deployment Runbook

## 1. Pre-Deployment Checklist

- [ ] Target commit passed CI (`lint`, `typecheck`, `build`, unit + integration + E2E + FastAPI tests) and Security scans.
- [ ] All release blockers in `docs/PRODUCTION_RELEASE_BLOCKERS.md` resolved for the target environment.
- [ ] Verified model artifacts (`border95-70c1decfd5ae`, 8 SHA-256 checksums) present on host at `AI_MODEL_HOST_DIR`.
- [ ] TLS certificates mounted at `infra/nginx/certs/fullchain.pem` and `privkey.pem`.

## 2. Deployment Sequence

1. **Take Pre-Release Database Backup:**
   ```bash
   DATABASE_URL="$MIGRATION_DATABASE_URL" BACKUP_DIR="/var/backups/naillix" ./scripts/backup-postgres.sh
   ```
2. **Apply Database Migrations (Expand-Contract Safe):**
   ```bash
   DATABASE_URL="$MIGRATION_DATABASE_URL" npm run prisma:migrate:deploy
   ```
3. **Pull / Build Immutable Container Images & Start Stack:**
   ```bash
   docker compose -f docker-compose.prod.yml --env-file /etc/naillix/.env.production up -d --remove-orphans
   ```
4. **Verify Readiness & Smoke Checks:**
   - `GET https://<domain>/healthz` -> `200 OK`
   - Internal `GET http://api:3000/api/v1/health/ready` -> `200 OK` (PostgreSQL + Redis healthy)
   - Internal `GET http://ai-service:8000/ready` -> `200 OK` (`version: "border95-70c1decfd5ae"`)
   - Internal ClamAV `clamdcheck.sh` -> exit `0`
   - Public `GET https://<domain>/api/docs` -> `404` (Swagger blocked in production)
5. **Post-Deploy Monitoring:** Watch structured Pino logs (`5xx` rate, auth failure spikes, BullMQ failed jobs, Redis memory, PostgreSQL slow queries) for 30 minutes.
