# Payments and billing

Patients can pay the fee captured on their own active clinic or video reservation. The payment purpose is set by the server. A patient profile needs a billing phone number. PostgreSQL holds the ledger and refund reservations. Redis holds the short-lived hosted checkout URL. Only the owning checkout request can retrieve that URL.

## HTTP contract

All paths are relative to `/api/v1`. Authenticated reads return explicit ledger fields. Amounts in EGP are decimal strings, refund requests use integer minor units.

| Method | Path | Caller and behavior |
|---|---|---|
| POST | /payments/checkout | Patient submits consultationId, method, requestKey (UUID). Returns reference, status and nullable checkoutUrl. |
| GET | /payments | Own history, descending date and ID. Optional page, limit (1–100), status. |
| GET | /payments/:ref | Own payment, receipt identifier and refund progress. |
| POST | /payments/paymob/webhook?hmac=… | Paymob transaction callback. Valid delivery returns 200, malformed or unauthenticated delivery returns 401. |
| GET | /billing/invoices | Own receipts with page and limit. |
| GET | /billing/invoices/:id | Own receipt metadata. |
| GET | /billing/invoices/:id/pdf | Download private PDF for the receipt. |
| GET | /billing/payment-methods | Own display references only. |
| PATCH | /billing/payment-methods/:id/default | Set the owned default under a user lock. |
| DELETE | /billing/payment-methods/:id | Remove the owned reference. A current or past-due subscription blocks removal. |
| GET | /admin/payments | Administrator lookup, pagination and status filter. |
| GET | /admin/payments/reviews | Page the historical reconciliation and unmatched-transaction journal. |
| GET | /admin/payments/:ref | Inspect review reason and provider identifiers. |
| POST | /admin/payments/:ref/reconcile | Perform authenticated provider inquiry and return local state. |
| POST | /admin/payments/:ref/refunds | Administrator submits requestKey and amountMinor for a sandbox refund. |

The receipt identifies the original payment and current refunded amount. Tax registration, tax calculations and compliant tax-invoice issuance need merchant and jurisdictional requirements.

## Subscription billing and later phases

The existing PaymentEntityType distinguishes consultation, subscription and ai_report. Only consultation checkout currently has an approved price source. [Subscription checkout](SUBSCRIPTION_PAYMENT_FLOW.md) uses the same ledger, provider and receipts and requires confirmed pricing. The [report policy](ENTITLEMENT_ARCHITECTURE.md) covers both report and PDF access. Phase 13 can join consultation.doctorId and paymentId, the snapshotted fee and cumulative refund for settlement assessment. Commissions and settlement eligibility rules require approval.
