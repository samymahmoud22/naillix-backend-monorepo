# Naillix Backend — Release Rollback Guide

## 1. Application Rollback (Zero Schema Breaking Change)

1. Identify the last known-good immutable image tag (`IMAGE_TAG=<previous_sha>`).
2. Re-deploy with `docker compose -f docker-compose.prod.yml --env-file /etc/naillix/.env.production up -d` (or trigger `.github/workflows/cd.yml` with the previous `image_tag`).
3. Verify `GET /api/v1/health/ready` returns `200 OK` and `5xx` rate returns to baseline.

## 2. Database Migration Rollback Policy

- **Expand-and-Contract Rule:** Never ship destructive column/table drops in the same release as application code changes.
- Because Prisma migrations are forward-only (`prisma migrate deploy`), if a schema migration causes a production defect:
  1. First roll back the application container to the previous compatible tag if the migration was additive.
  2. If data corruption occurred, place the edge proxy in maintenance mode and restore the pre-release snapshot using `scripts/restore-postgres.sh`.
- **Financial Ledger Rule:** Never manually delete rows from `finance_entries` (enforced append-only by DB trigger); correct financial errors exclusively via compensating adjustment/refund entries.
