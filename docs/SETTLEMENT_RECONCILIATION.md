# Financial reconciliation

The daily scan compares verified consultation payments with journal captures, eligible completed consultations with accruals, commission evidence with the saved policy, cumulative refunds with deltas, allocation counts with settlement items and settlement totals with item amounts. It checks failed reservations, payout evidence and account eligibility. Cases are unique by source UUID and reason. A missing historical entry is flagged for investigation without fabricating a transaction. Pre-existing rows remain unchanged.

## Manual investigation

1. With reviewer permission, use GET /api/v1/admin/settlements/issues and /audit. Identify the source as payment, settlement, doctor or unexpected transfer reference. Review batch items and snapshot amounts. Keep the case ID.
2. For payment evidence follow the existing [payment investigation](PAYMENT_RECONCILIATION.md). Compare the merchant reference, verified amount, cumulative refunds and approved rate at the time of completion. Record disputed pending, approved or failed batches through the review command.
3. For an uncertain outbound attempt, preserve the UUID and compare the original transfer with authenticated provider records. Compare destination fingerprint, currency, amount and confirmation identity. Never submit a second transfer during uncertainty. If no provider is configured, retain the case for the finance owner.
4. An internal approver-only compensation operation can reverse an invalid, unallocated earning and its matching commission once after a documented invalid_earning case. It accepts no amounts. Refund disputes and post-payout recovery have no automatic correction or debit policy. No public case-close or paid override is exposed.
5. Run the checks again after authorized resolution and retain the case history. Audit events identify committed facts. Avoid recording account numbers, patient names or medical information in support notes.

Review holds remain in place until the owner approves a resolution workflow. The scheduler catches up with outstanding eligible work. Service downtime cannot release an in-flight payout for resubmission.
