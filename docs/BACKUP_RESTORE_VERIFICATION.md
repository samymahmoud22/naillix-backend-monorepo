# PostgreSQL Backup & Restore Verification — Phase 17

Executed via `node --env-file=.env scripts/verify-phase17-performance-and-backup.cjs` against `naillix-postgres` (PostgreSQL 16) using `naillix_test` as the source and a disposable `naillix_restore_verify` database as the target (`naillix_dev` was NEVER touched or overwritten).

## Observed Results
- **Source Database:** `naillix_test` (14 applied Prisma migrations).
- **Backup Command:** `pg_dump -U naillix -d naillix_test` -> **1,397,166 bytes** (~1.33 MiB) in **1,206.1 ms**.
- **Restore Command:** `psql -U naillix -d naillix_restore_verify -v ON_ERROR_STOP=1` -> completed with **0 errors** in **6,784.9 ms**.
- **Post-Restore Integrity Parity (`source` vs. `restored`):**
  - Public tables: **44 / 44**
  - Seeded system `admin_roles`: **8 / 8**
  - Immutable `finance_entries` rows: **818 / 818**
  - Applied `_prisma_migrations`: **14 / 14**
- **Cleanup:** Disposable `naillix_restore_verify` dropped cleanly in `finally`.
- **Phase 18 Scope:** Automated scheduled encrypted backups, point-in-time recovery (PITR), and private S3/MinIO object replication belong to Phase 18 deployment.
