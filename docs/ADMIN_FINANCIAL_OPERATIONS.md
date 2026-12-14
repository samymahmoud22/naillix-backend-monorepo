# Admin Financial Operations & Separation of Duties — Naillix

Phase 15 reuses the authoritative Phase 11 (`PaymentsModule`), Phase 12 (`SubscriptionsModule`), and Phase 13 (`SettlementsModule`) financial engines and overlays granular `AdminPermissionsGuard` scopes:

| Operation | Endpoint | Granular Permission | Additional Control |
|---|---|---|---|
| View financial dashboard | `GET /admin/dashboard/financial` | `dashboard:financial` | Verified payments (`verified_at IS NOT NULL`) only |
| List/inspect payments & reviews | `GET /admin/payments*` | `payments:read` | Read-only |
| Reconcile payment | `POST /admin/payments/:ref/reconcile` | `payments:reconcile` | Authoritative provider inquiry only (never manual mark-paid) |
| Issue refund | `POST /admin/payments/:ref/refunds` | `payments:refund` | Idempotent `requestKey`, remaining refundable amount validation |
| View/manage plans | `GET/PATCH /admin/plans*` | `subscriptions:read` / `plans:manage` | Preserves `isPriceConfirmed` & historical price snapshots |
| Review settlements / issues / export | `GET /admin/settlements*` | `settlements:read` / `exports:financial` | **AND** `SETTLEMENT_REVIEWERS` env UUID grant |
| Approve / hold settlement | `POST /admin/settlements/:id/{approve,review}` | `settlements:approve` | **AND** `SETTLEMENT_APPROVERS` env UUID grant |
| Dispatch settlement payout | `POST /admin/settlements/:id/payout` | `settlements:execute` | **AND** `SETTLEMENT_OPERATORS` env UUID grant (`PENDING_PROVIDER_CONFIGURATION`) |

- No endpoint exists to manually mark a payment successful without provider verification.
- Historical `finance_entries` ledger rows are immutable.
- Full IBAN values are never exposed in any admin API or CSV export.
