# Subscription security

JWT guards establish identity and role. Strict request validation rejects extra fields. The server selects price, currency, plan duration and beneficiary. Checkout keys are scoped to the authenticated user across payment purposes. The billing service rechecks activation eligibility within the capture transaction.

Administrative price writes lock the plan and record previous and new price, confirmation and availability. The API clears confirmation on any price edit. Production activation requires separately approved catalog pricing, enabled Paymob credentials and authenticated transaction evidence. No user endpoint accepts a period end, activation status, card token or entitlement override.

Own-period history and saved-method updates use the authenticated user ID. Payment and receipt links use existing resource checks. Application request logs mask financial route details. Receipt and membership responses use private cache policy. Uncertain charges and full or partial refunds require reconciliation. [Payment security](FINANCIAL_SECURITY.md).
