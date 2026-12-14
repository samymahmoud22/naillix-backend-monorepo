# Settlement and attempt transitions

```mermaid
stateDiagram-v2
  [*] --> pending
  pending --> approved
  pending --> review
  approved --> review
  approved --> processing
  processing --> paid
  processing --> failed
  failed --> review
  failed --> retrying
  retrying --> paid
  retrying --> failed
  paid --> [*]
```

Pending, paid, failed and retrying are the existing statuses. Approved records the administrative decision. Processing records the reservation before I/O. Review blocks disputed funds without releasing items. Paid and review cannot be reopened through this API. A failed second attempt needs investigation. An ambiguous provider result keeps processing or retrying until inquiry resolves it. A delayed response to a previous attempt cannot finalize a newer attempt.

A matching confirmation requires the same reference, amount, currency, destination and unique provider confirmation. A failed result appends a release. There is no administrator mark-paid API. [Payout boundaries](PAYOUT_PROVIDER_INTEGRATION.md).
