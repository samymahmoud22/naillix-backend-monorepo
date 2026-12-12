# Financial security

Payment amounts originate in the reservation and use Decimal-to-integer conversion. Strict request schemas reject price, currency, user and status overrides. The patient owns the reservation, invoice and saved-method queries. Administrator guards and service-level checks protect financial mutations. The ledger stores the provider order/capture identifiers, amount, cumulative refunds and audit events.

Provider requests use fixed HTTPS hosts, a bounded timeout, no automatic redirect and no automatic retry of money-changing operations. Card entry is hosted. Financial responses and logs use explicit fields. The client secret in a hosted checkout URL is sensitive and expires with the intention. Restrict Redis and ledger access to their service identities.

Use the dependency audit and sandbox checklist before release. Merchant enrollment, token custody and production PCI assessment remain outstanding.
