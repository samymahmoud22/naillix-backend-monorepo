# Naillix Backend — Production Environment Guide

## 1. Template & Secret Hygiene

- Use `.env.production.example` as the authoritative variable inventory.
- **Never commit `.env` or `.env.production`.** Inject production secrets exclusively through a secret manager (AWS Secrets Manager, GCP Secret Manager, HashiCorp Vault, or GitHub Environment Secrets).
- Every cryptographic key (`JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `ADMIN_MFA_ENCRYPTION_KEY`, `BANK_ACCOUNT_ENCRYPTION_KEY`, `DEVICE_TOKEN_ENCRYPTION_KEY`, `AI_SERVICE_API_KEY`) must be independently generated with at least 256 bits of CSPRNG entropy (`openssl rand -hex 32`).

## 2. Mandatory Production Startup Gates (`env.validation.ts`)

When `NODE_ENV=production`, the NestJS configuration validator refuses to start unless:
1. `ADMIN_MFA_REQUIRED=true` (administrators must complete TOTP MFA before accessing sensitive routes).
2. `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` are distinct, strong secrets.
3. All required database, Redis, S3, and encryption keys pass Zod schema validation.
4. `MALWARE_SCAN_ENABLED=true` with reachable ClamAV (`CLAMAV_HOST`, `CLAMAV_PORT`) so restricted document uploads fail closed.

## 3. Database Role Separation (`infra/postgres/init-roles.sql`)

- **`naillix_migrator`** (`MIGRATION_DATABASE_URL`): Used exclusively during controlled CI/CD migration jobs (`prisma migrate deploy`).
- **`naillix_app`** (`DATABASE_URL`): Least-privilege runtime role with `SELECT/INSERT/UPDATE/DELETE` DML only (`NOSUPERUSER NOCREATEDB NOCREATEROLE`), `TRUNCATE` revoked.
