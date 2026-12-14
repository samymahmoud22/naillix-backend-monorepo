# Admin Dashboard Analytics & Metric Definitions — Naillix

## 1. Operational Metrics (`GET /api/v1/admin/dashboard`, `dashboard:read`)
- Date window bounded to `<= 366` days (`from <= to`; defaults to last 30 days UTC).
- **`totalPatients` / `activePatients`:** Non-deleted `users` with `role = 'patient'` (and `status = 'active'`).
- **`totalDoctors` / `verifiedDoctors` / `pendingDoctorVerifications`:** Non-deleted `doctor_profiles` by `verification_status` (`pending` requires `verification_submitted_at IS NOT NULL`).
- **`suspendedAccounts`:** Non-deleted `users` with `status = 'suspended'`.
- **`totalAppointments` / `upcomingAppointments` / `completedConsultations` / `cancelledConsultations`:** Aggregated from `consultations` (`canceled` + `declined`).
- **`totalAiScans`:** Non-deleted `nail_scans` in window.
- **`activeSubscriptions`:** `subscriptions` with `status IN ('active','canceled')` and `current_period_end > NOW()`.

## 2. Financial Metrics (`GET /api/v1/admin/dashboard/financial`, `dashboard:financial`)
- Currency: `EGP` only (never mixed currencies; decimal minor-unit safe).
- **Authoritative Rule:** Only payments with `status IN ('successful','refunded')` AND `verified_at IS NOT NULL` are counted. Pending/unverified payments are **never** counted as revenue.
- Clearly separates: `grossVerifiedPaymentsEgp`, `subscriptionPaymentsEgp`, `consultationPaymentsEgp`, `refundsTotalEgp`, `netCapturedAfterRefundsEgp`, `doctorLiabilitiesEgp` (from `finance_entries` `earning`), `approvedCommissionsEgp` (`commission`), `pendingSettlementsEgp`, `completedSettlementsEgp`, `openFinancialDiscrepanciesCount`, `paymentMethodBreakdown`, and UTC `dailyRevenueSeries`.

## 3. Local Synthetic Query Measurements
Measured on local Docker PostgreSQL 16 + Redis 7 (`apps/api/test/admin.int-spec.ts`, Windows 10 host, synthetic test dataset):
- Operational dashboard aggregation: **53.43 ms**
- Patient list pagination (20/page): **17.34 ms**
- Audit log cursor pagination (25/page): **7.28 ms**
- Financial dashboard aggregation: **21.69 ms**
- Payments CSV export (2 rows): **16.57 ms**, heap delta **86.7 KB**

> These are local synthetic baseline measurements only; they do not represent production-scale throughput. Load testing belongs to Phase 17.
