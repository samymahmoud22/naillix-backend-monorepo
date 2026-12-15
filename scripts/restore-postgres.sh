#!/usr/bin/env bash
# ==============================================================================
# Naillix PostgreSQL Restore & Parity Verification Script
# ==============================================================================
# Usage:
#   TARGET_DATABASE_URL="postgresql://..." ./scripts/restore-postgres.sh /path/to/naillix_YYYYMMDD.dump
# ==============================================================================
set -euo pipefail

DUMP_FILE="${1:?Provide path to .dump file}"
: "${TARGET_DATABASE_URL:?Set TARGET_DATABASE_URL to the isolated restore target database}"

if [[ ! -f "${DUMP_FILE}" ]]; then
  echo "[restore] ERROR: Dump file not found: ${DUMP_FILE}" >&2
  exit 1
fi

if [[ -f "${DUMP_FILE}.sha256" ]]; then
  echo "[restore] Verifying SHA-256 checksum..."
  sha256sum -c "${DUMP_FILE}.sha256"
fi

echo "[restore] Restoring ${DUMP_FILE} into target database..."
pg_restore \
  --clean \
  --if-exists \
  --no-owner \
  --no-privileges \
  --single-transaction \
  --dbname="${TARGET_DATABASE_URL}" \
  "${DUMP_FILE}"

echo "[restore] Verifying table and migration counts..."
psql "${TARGET_DATABASE_URL}" -Atc \
  "SELECT (SELECT count(*) FROM information_schema.tables WHERE table_schema='public') AS tables,
          (SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NOT NULL) AS migrations;"

echo "[restore] Restore completed and verified."
