#!/usr/bin/env bash
# ==============================================================================
# Naillix PostgreSQL Encrypted-Ready Logical Backup Script
# ==============================================================================
# Usage:
#   DATABASE_URL="postgresql://..." BACKUP_DIR="/var/backups/naillix" ./scripts/backup-postgres.sh
# ==============================================================================
set -euo pipefail

: "${DATABASE_URL:?Set DATABASE_URL before running backup-postgres.sh}"
BACKUP_DIR="${BACKUP_DIR:-./backups}"
TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT_FILE="${BACKUP_DIR}/naillix_${TIMESTAMP}.dump"
SHA_FILE="${OUT_FILE}.sha256"

mkdir -p "${BACKUP_DIR}"
chmod 700 "${BACKUP_DIR}"

echo "[backup] Starting pg_dump (custom format, compression=6)..."
pg_dump "${DATABASE_URL}" \
  --format=custom \
  --compress=6 \
  --no-owner \
  --no-privileges \
  --file="${OUT_FILE}"

sha256sum "${OUT_FILE}" > "${SHA_FILE}"
chmod 600 "${OUT_FILE}" "${SHA_FILE}"

echo "[backup] Completed: ${OUT_FILE}"
echo "[backup] Checksum : $(cat "${SHA_FILE}")"
