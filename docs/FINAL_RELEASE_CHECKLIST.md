# Naillix Backend — Final Release Checklist

## Completed & Verified Locally
- [x] All 18 backend phases implemented cleanly in TypeScript/NestJS + Python/FastAPI.
- [x] `TASK-07.2` standalone doctor scan review & photo retake workflow implemented and E2E-tested.
- [x] `349/349` automated tests passing (including 2 consecutive deterministic E2E runs).
- [x] V8 unit coverage enabled and measured without native crashes.
- [x] `0` production `npm audit --omit=dev` vulnerabilities; `0` high/critical findings.
- [x] `14/14` Prisma migrations applied and verified up to date.
- [x] Live OpenAPI (`docs/openapi-v1.json`, 146 paths / 162 operations) & Postman collection exported.
- [x] Production Docker Compose (`docker-compose.prod.yml`), Nginx TLS/WSS proxy, least-privilege Postgres SQL, backup/restore scripts, and GitHub Actions CI/Security/CD workflows created.
- [x] Zero real secrets, Figma exports, or DB dumps tracked by Git.

## Required Before Public Production Launch
- [ ] Push repository to GitHub and execute `.github/workflows/ci.yml` and `.github/workflows/security.yml` cleanly on Linux runners.
- [ ] Verify real `clamav/clamav:1.4` EICAR/clean scanning and `requirements-model.txt` AI container on staging Linux host.
- [ ] Provision production secrets in secret manager (Paymob, FCM, Google/Apple OAuth, LiveKit TURN, SMTP, Postgres, Redis, S3).
- [ ] Obtain product/business approval for pricing, commission, and payout rail partner.
- [ ] Obtain clinical validation for `border95-70c1decfd5ae` and legal sign-off for medical retention/deletion policy.
