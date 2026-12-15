# Naillix Backend — CI/CD Guide

> [!IMPORTANT]
> The GitHub Actions workflow files below were **created and validated syntactically in the local repository** during Phase 18. Because this repository has **not been pushed to GitHub**, these workflows have **NOT yet been executed on GitHub Actions runners** (`PENDING_CI_EXECUTION`).

## 1. Workflows Created

| Workflow | File | Trigger | Responsibilities |
| :--- | :--- | :--- | :--- |
| **CI** | `.github/workflows/ci.yml` | Push & PR to `main`/`develop` | Prisma validate/generate, Prettier check, ESLint, TypeScript `tsc --noEmit`, NestJS build, Jest unit tests + V8 coverage, Integration & E2E against Postgres/Redis/MinIO/Mailpit, FastAPI `pytest`, `docker-compose.prod.yml` validation, API & AI image builds |
| **Security** | `.github/workflows/security.yml` | Push/PR to `main` + weekly Monday 03:00 UTC | `npm audit --omit=dev --audit-level=moderate`, `npm audit --audit-level=high`, `pip-audit`, Gitleaks secret scanning, Semgrep SAST (`typescript`, `python`, `owasp-top-ten`, `secrets`), Trivy filesystem & API image scans (`HIGH,CRITICAL`) |
| **CD** | `.github/workflows/cd.yml` | Manual `workflow_dispatch` | Builds immutable SHA-tagged API & AI (`requirements-model.txt`) images; deploys to `staging` or `production` with a **mandatory GitHub Environment manual approval gate** on `production` |

## 2. Required GitHub Repository Setup Before First Run

1. Create GitHub Environments `staging` and `production`; require at least 1–2 designated reviewers on `production`.
2. Populate environment secrets matching `.env.production.example`.
3. Enable branch protection on `main` requiring `api-quality-and-unit`, `api-integration-and-e2e`, `ai-service-tests`, `docker-build-check`, and `security` checks to pass.
