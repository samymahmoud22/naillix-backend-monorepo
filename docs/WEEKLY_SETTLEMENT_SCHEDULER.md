# Tuesday settlement preparation

TASK-13.1 fixes Tuesday and a Wednesday recovery job. Configure SETTLEMENT_TIMEZONE as an IANA name, default Africa/Cairo. Leave SETTLEMENT_CUTOFF blank until the local HH:mm has been approved. The local business time is converted with Temporal and calendar arithmetic. DST gaps and folds use Temporal compatible disambiguation. The precise cutoff is persisted in UTC.

BullMQ checks readiness every minute and at startup. This is polling frequency, independent of the business cutoff. Each run determines the latest elapsed Tuesday, then sweeps outstanding eligible unallocated earnings strictly before that instant. Missed weeks are caught up in the latest cycle. The start date reflects the earliest included accrual. Doctor and Tuesday form the batch key. No empty batches are created. PostgreSQL locks and unique constraints protect concurrent workers.

Preparation does not initiate a payout. An already authorized transfer with one confirmed failure may enter a single Wednesday retry after a fresh matching failure inquiry. The retry uses the same configured local clock time. Unknown results are inquiry-only. An outage beyond Wednesday triggers recovery on restart. The test adapter exercises this path. No production rail or holiday schedule is configured. Daily reconciliation remains separate from the cutoff.
