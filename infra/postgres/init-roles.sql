-- ============================================================================
-- Naillix PostgreSQL Least-Privilege Runtime Role Setup
-- ============================================================================
-- Separates schema migration ownership (naillix_migrator) from application
-- runtime DML privileges (naillix_app). Run once during initial DB bootstrap
-- using psql with -v app_password="'<STRONG_PASSWORD>'".
-- ============================================================================

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'naillix_app') THEN
    CREATE ROLE naillix_app LOGIN PASSWORD :'app_password' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
  END IF;
END
$$;

REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO naillix_app;

-- Grant DML on existing tables and sequences
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO naillix_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO naillix_app;

-- Ensure future tables created by migrations grant DML automatically
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO naillix_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO naillix_app;

-- Explicitly prevent runtime role from altering or dropping immutable ledger tables
REVOKE TRUNCATE ON ALL TABLES IN SCHEMA public FROM naillix_app;
