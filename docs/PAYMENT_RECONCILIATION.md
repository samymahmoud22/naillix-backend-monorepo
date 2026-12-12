# Financial investigation and reconciliation

Use an administrator JWT to look up the internal payment reference. Inspect local status, order, captured transaction, review reason, refunds and receipt. POST to its reconcile endpoint to query the original transaction, known order or special_reference. An unavailable provider returns 503. Retain the reference and retry inquiry after service recovery.

Use the audit journal to investigate unmatched callbacks, multiple successful transactions on one order, provider mismatches, uncertain checkout creation and late money. Match merchant account, environment, EGP amount, rail and ownership in the dashboard before resolving compensation with the business owner. A manual inquiry is read-only at Paymob. It can recover a missing callback through the same transactional confirmation path.

A refund in review reserves capacity until the cumulative amount on the original transaction confirms it. Escalate discrepancies to the merchant with the local and provider identifiers. Raw callbacks, credentials and patient information are unsuitable for support tickets.
