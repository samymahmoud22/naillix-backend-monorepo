# Security Scanner Results — Phase 17

| Tool / Check | Execution Status | Observed Result |
|---|---|---|
| **`npm audit --omit=dev`** | Executed | **0 vulnerabilities** (exit code 0) |
| **`npm audit --json`** (full incl. dev) | Executed | **21 moderate** (dev-only `jest`/`@nestjs/cli` transitive `glob`/`minimatch`), **0 high**, **0 critical** |
| **Local Secret Pattern Hygiene Scan** | Executed (`git ls-files`) | **0 matches** for PEM private keys, AWS keys, live Stripe keys, Google API keys |
| **ClamAV `INSTREAM` Adapter + EICAR** | Executed (mock local TCP `clamd` + E2E EICAR upload) | Clean `OK`, infected `FOUND`, EICAR rejected `400`, unreachable daemon fail-closed `scanner_unavailable` (`503`); live Docker `clamd` container deferred to Phase 18 |
| **Semgrep / Gitleaks / Trivy / OWASP ZAP / `pip-audit`** | **NOT INSTALLED on local Windows host** | **Not executed locally** — no results fabricated; MUST be enabled as mandatory GitHub Actions CI jobs in Phase 18 |
