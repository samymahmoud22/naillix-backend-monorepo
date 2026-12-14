# Immutable settlement journal

The application already has payment, refund, receipt and settlement records. A typed append-only transaction journal tracks their distinct financial effects. It is a settlement subledger. It does not implement a statutory general ledger, tax accounting or a chart of accounts.

Each entry holds an immutable UUID, unique operation key, payment ID and reference, doctor and consultation IDs, visit type, EGP Decimal, timestamp, optional settlement, actor and policy evidence. Source identity is validated on insertion by PostgreSQL. The snapshot IDs survive independently of operational record retention. A database trigger rejects row updates and deletes. Deployment roles must also have no TRUNCATE or schema-owner privileges.

| Fact | Signed amount | Invariant |
|---|---:|---|
| capture | +gross | Once per verified consultation payment |
| earning | +gross | Once per completed consultation and payment |
| commission | −fee | One rounded charge per approved earning, explicit zero permitted |
| refund | −delta | Dedupe on payment and cumulative refunded amount |
| allocation | +net | One settlement item per earning and consultation |
| reserve | +net | One per item and attempt |
| reversal | −net | Confirmed failed attempt releases its reservation |
| payout | +net | One confirmation per funded item |
| correction | −original | Unique link to a reversed earning or commission |

Never sum all fact types into one balance. A capture is payment evidence. The earning represents the doctor accrual. Net equals gross less the separately approved commission. Settlement totals must equal their item sum. Reserves less releases equal outstanding or confirmed transfers. Payment refund deltas must match the original cumulative refund and cannot exceed the capture.

Capture, refund and completion hooks use their caller's transaction. Batch creation locks the doctor profile then source payments in stable order. Administrative decisions and payout claims lock payments and the batch. A unique index permits one unresolved or successful attempt. External I/O happens after committing the claim. Database conflicts roll back all associated writes.

Journal facts and state transitions write finance.* audit events with durable IDs. Existing audit rows can feed Phase 14 with deduplication on the journal event ID. No push delivery or private clinical data is included. [Investigation](SETTLEMENT_RECONCILIATION.md).
