# Entitlement evaluation

EntitlementService provides the shared active-period predicate, the equivalent correlated SQL condition for chat, and the report policy. The active-subscription guard, doctor discovery, dashboard, booking calendar, consultation service, scan access and chat use those checks directly or through the existing doctor eligibility query.

Account, role, plan family, verification, status and UTC boundaries are evaluated at request time. A Phase 12 paid period requires a linked capture with verification time and provider transaction ID. Historical rows predating payment links retain their existing period-based grant. A refund retains the reviewed entitlement until policy authorizes additional action.

A feature is one input to resource authorization. ScanAccess applies owner or clinical relationship scope before the full report and PDF share the entitlement check. A stored per-scan unlock remains independent of Plus. The Plus path is configurable through PLUS_REPORT_ACCESS. Standalone report sales, quotas and recurring plans remain pending product decisions.

The worker reads persistent records for restart recovery. Redis serves BullMQ and short-lived checkout URLs. PostgreSQL holds the payment, period and committed event journal. A later notification consumer can deduplicate on audit ID without exposing patient records.
