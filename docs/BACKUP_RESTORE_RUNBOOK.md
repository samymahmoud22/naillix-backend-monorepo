# Naillix Backend — Backup & Restore Runbook

## 1. Automated Backup Policy

- **Script:** `scripts/backup-postgres.sh` (custom-format `pg_dump -Fc --compress=6` + SHA-256 checksum).
- **Schedule:** Daily automated full dump + continuous WAL archiving / PITR on managed PostgreSQL.
- **Storage:** Encrypted off-site private bucket (SSE-KMS) with object lock / retention aligned with confirmed legal medical retention policy (currently `PENDING_LEGAL_DECISION`).

## 2. Restore & Parity Verification

1. Provision an isolated target database (never overwrite a live database without a fresh snapshot).
2. Run:
   ```bash
   TARGET_DATABASE_URL="postgresql://..." ./scripts/restore-postgres.sh /var/backups/naillix/naillix_YYYYMMDDTHHMMSSZ.dump
   ```
3. Confirm SHA-256 checksum passes and table + migration counts match source (`44` public tables, `14` applied migrations as of Phase 18).
4. **Local Verification Evidence (Phase 17):** Verified locally on PostgreSQL 16 (`1.21s` dump, `6.78s` restore, exact `44|8|818|14` parity across tables, admin roles, rows, and migrations).
