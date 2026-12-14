# Doctor financial API

All operations use /api/v1 and a member JWT. Doctor routes require verified status and a current Pro entitlement. The API takes the doctor identity from the session. Administrator access requires both platform permission and the matching financial grant.

| Method and path | Permission | Result |
|---|---|---|
| GET /doctors/me/earnings | Doctor | EGP overview, type breakdown, commission and payout readiness |
| GET /doctors/me/payments | Doctor | Journal history, optional kind filter |
| GET /doctors/me/settlements | Doctor | Own batches, optional status |
| GET /doctors/me/settlements/:id | Doctor | Own batch, underlying consultation IDs, references, rate and net |
| GET /doctors/me/bank | Doctor | Last four digits and ownershipVerified |
| PUT /doctors/me/bank | Doctor | Requires iban and currentPassword. Returns masked view |
| GET /admin/settlements | Reviewer | Batches by doctorId and status |
| GET /admin/settlements/:id | Reviewer | Snapshot and items |
| GET /admin/settlements/report | Reviewer | Aggregate consultation finance |
| GET /admin/settlements/export | Reviewer | One filtered page of CSV |
| GET /admin/settlements/issues | Reviewer | Discrepancy IDs, source IDs, reason and time |
| GET /admin/settlements/audit | Reviewer | Action, actor ID, target ID and time |
| POST /admin/settlements/:id/approve | Approver | Recheck pending batch and approve |
| POST /admin/settlements/:id/review | Approver | Hold eligible batch for investigation |
| POST /admin/settlements/:id/payout | Operator | Dispatch boundary, disabled outside deterministic tests |

Use an empty object for the three commands. The server rejects extra body fields, including amounts and status. Lists support page starting at 1 and limit 1–100, default 20. Dates use ISO UTC from inclusive and to exclusive. Summary accepts week, month or year as period instead of explicit dates. See [report definitions](FINANCIAL_REPORTING.md).

Expect 400 for invalid input, 401 for missing or invalid sessions, 403 for authorization, 404 for missing or inaccessible resources, 409 for conflicts, 429 for throttling and 503 for a missing bank key or rail. No endpoint accepts external transfer confirmation. See [state transitions](SETTLEMENT_STATE_MACHINE.md) and [Flutter instructions](SETTLEMENT_FLUTTER_INTEGRATION.md).
