# Admin CSV Export Security — Naillix

## 1. Supported Export Endpoints
- `GET /api/v1/admin/exports/payments.csv` (requires `exports:financial`; bounded date range `<= 366` days; max `ADMIN_EXPORT_MAX_ROWS` rows, default 5000).
- `GET /api/v1/admin/exports/patients.csv` (requires `exports:operational`; non-PHI summary only; max `ADMIN_EXPORT_MAX_ROWS` rows).
- Existing `GET /api/v1/admin/settlements/export` (requires `exports:financial` + `SETTLEMENT_REVIEWERS`).

## 2. Security Controls
- **CSV Formula Injection Protection (`sanitizeCsvCell`):** Any cell whose value (or leading-whitespace-trimmed value) starts with `=`, `+`, `-`, `@`, `\t`, or `\r` is prefixed with a single quote (`'`) and RFC-4180 quoted.
- **Safe HTTP Headers:** `Content-Type: text/csv; charset=utf-8`, `Content-Disposition: attachment; filename="naillix-...-YYYY-MM-DD.csv"`, `X-Content-Type-Options: nosniff`, `Cache-Control: private, no-store`.
- **Sensitive Data Exclusion:** Never includes IBANs, payment card tokens, passwords, OTPs, medical images, AI diagnoses, or clinical notes.
- **Audit Logging:** Every export writes `admin.export_payments_csv` or `admin.export_patients_csv` with actor ID, date range, filter, and row count.
