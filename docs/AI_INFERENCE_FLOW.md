# Processing and recovery

| From | Event | To |
| --- | --- | --- |
| New | Create without photos | draft |
| New or draft | Submit with validated photos | queued |
| queued | Worker atomically claims a live row | processing |
| processing | All images return validated results | completed |
| processing | Transient error with attempts remaining | queued |
| processing | Nonretryable image/contract error or exhausted budget | failed |
| processing | Expired lease with attempts remaining | processing with a new attempt number |

Soft deletion applies in any state. A conditional write requires an undeleted scan, the processing state and the same attempt number. The original clinical and review enums keep their meanings. A new classifier result leaves the clinical category null pending an approved mapping.

The PostgreSQL queued row is durable dispatch intent. Immediately on submission, on startup and every five seconds, a dispatcher checks queued rows and expired leases in UUID-ordered pages. It adds BullMQ jobs with stable scan UUIDs. Payloads contain only scanId. Redis uses bounded exponential backoff. A database attempt counter bounds work across a worker restart or loss of queue state. The lease outlasts the configured processing deadline. Completed and failed BullMQ jobs are removed, while scan status remains queryable in PostgreSQL.

A single database transaction locks the draft, counts existing images and inserts the entire upload batch. Submission takes the same lock. Storage failures and transaction failures trigger compensating deletion of uploaded objects. A host crash between S3 upload and SQL commit can leave an unreferenced private object. Operational reconciliation must respect the pending retention policy.

Each worker checks the owner prefix before retrieving private bytes. It applies a job deadline and a per-image request deadline. It validates the service identity through the configured private endpoint and shared key, the response correlation, release version, taxonomy and numeric range. The complete report is one conditional database update after all image responses. The asynchronous API returns technical failure codes and preserves upstream details internally.
