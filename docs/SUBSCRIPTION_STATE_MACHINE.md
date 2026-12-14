# Period and payment states

```mermaid
flowchart TD
  A[Eligible plan] --> B[Payment pending]
  B -->|Decline| C[Failed payment]
  B -->|Verified capture| D[Paid period]
  B -->|Late or conflicting capture| E[Financial review]
  D -->|Cancellation| F[Canceled through paid end]
  D -->|End reached| G[Expired]
  F -->|End reached| G
  D -->|Manual renewal| H[Renewal payment pending]
  G -->|Eligible manual renewal| H
  H -->|Verified capture| I[New paid period]
  H -->|Decline| J[Original period unchanged]
  D -->|Verified refund| K[Refund review]
```

Payment rows represent pending purchases and pending renewals. Only a confirmed payment creates the corresponding period. Active or canceled rows confer access during the half-open UTC interval from currentPeriodStart through, but excluding, currentPeriodEnd. A prepaid next period starts at the preceding end. Legacy past_due and expired rows grant no premium access.

The subscription-recovery BullMQ queue runs expiration on startup and daily. Its conditional update and expired event share a transaction. An interrupted sweep resumes from due rows on the next run. Request authorization evaluates timestamps even when the worker is unavailable. Reconciliation runs at startup and every five minutes. The audit journal carries activated, renewed, canceled, expired, renewal_failed, method_changed, checkout_started and refund_review facts. The expiring event is reserved for a future approved reminder schedule. Push delivery belongs to Phase 14.
