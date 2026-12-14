# Software Supply Chain Security — Naillix

## 1. Node.js Dependencies (`apps/api` + Root Workspace)
- **`npm audit --omit=dev` (Production Runtime Tree):** **0 vulnerabilities** (verified after adding `firebase-admin` in Phase 14 and `helmet` in Phase 16).
- **`npm audit` (Full Tree incl. Dev Toolchain):** **21 moderate** findings (0 high, 0 critical), confined to dev-only `jest` / `ts-jest` / `@nestjs/cli` transitive `glob` & `minimatch` packages. Dev dependencies are pruned via `npm prune --omit=dev` in `apps/api/Dockerfile`.
- Lockfile integrity maintained via `package-lock.json` (`npm ci` in Docker/CI). `npm audit fix --force` was strictly avoided.

## 2. Python Dependencies (`apps/ai-service`)
- Installed core runtime packages observed in `.venv`: `fastapi==0.165.2`, `starlette==1.10.0`, `pydantic==2.14.4`, `pydantic_core==2.50.5`, `uvicorn==0.56.0`, `pillow==13.0.0`.
- **Tool Limitation:** `pip-audit` was not installed in the local Python environment; running `pip-audit` and generating CycloneDX/SPDX SBOMs must be enforced in GitHub Actions CI (Phase 18).
