# Flutter handoff

1. For a verified Pro doctor, use GET /api/v1/doctors/me/earnings?period=month. Display gross, pendingGross, reviewGross, available, allocated and paid separately. Parse decimal strings without binary floating-point arithmetic. Show a pending label when the rate or cutoff is absent. A preparation date is no guarantee of bank receipt.
2. Use /doctors/me/payments?kind=earning or kind=refund with page, limit, from and to. Show the provided reference and consultation type. Keep authorization and private financial data out of analytics.
3. Load /doctors/me/settlements and the selected /doctors/me/settlements/:id. Display pending, approved, processing, retrying, failed, review and paid without inferring payment success locally.
4. GET /doctors/me/bank returns only last4 and the verification flag. If bank onboarding is enabled, PUT the normalized iban and currentPassword over authenticated HTTPS. Do not persist either field. Clear controls after submission and reload the masked view.
5. On 403 refresh session and entitlement state. A 409 requires a fresh status check. A 503 means configuration is missing. Never show a transfer confirmation based on a local button, redirect or notification.

[All routes and filters](DOCTOR_SETTLEMENTS_MODULE.md) · [Balance definitions](FINANCIAL_REPORTING.md).
