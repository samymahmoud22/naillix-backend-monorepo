# Production Security Checklist — Naillix Backend

Before any staging or production deployment (Phase 18), verify every gate below:

- [ ] Set `NODE_ENV=production`, `SWAGGER_ENABLED=false`, `ADMIN_MFA_REQUIRED=true`, `MALWARE_SCAN_FAIL_CLOSED=true`.
- [ ] Inject unique, high-entropy runtime secrets from a secret manager (`JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `DATA_ENCRYPTION_KEY`, `BANK_ENCRYPTION_KEY`, `AI_SERVICE_API_KEY`, `PAYMOB_HMAC_SECRET`, `LIVEKIT_API_SECRET`).
- [ ] Configure strict production `API_CORS_ORIGINS` (HTTPS origins only; wildcard `*` is rejected by `env.validation.ts`).
- [ ] Provision least-privilege PostgreSQL application role (separate from migration/owner role) with TLS enabled.
- [ ] Enable Redis authentication + TLS (`rediss://`) on a private VPC subnet.
- [ ] Deploy ClamAV (`clamd` + `freshclam`) sidecar and configure `CLAMAV_HOST`.
- [ ] Pin immutable SHA-256 base image digests in `Dockerfile`s and run Trivy, Semgrep, Gitleaks, `npm audit`, and `pip-audit` in CI.
- [ ] Close all remaining release blockers in [PRODUCTION_RELEASE_BLOCKERS.md](PRODUCTION_RELEASE_BLOCKERS.md) (external OAuth, Paymob, FCM, LiveKit TURN, Payout rail, AI clinical validation, retention policies, `TASK-07.2`).
- [ ] Complete independent third-party penetration testing and legal/healthcare compliance review.
