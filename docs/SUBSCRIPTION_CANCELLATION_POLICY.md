# Cancellation at period end

An owner submits the period ID and optionally a short reason code. The first cancellation records canceledAt, status canceled and one audit event. A repeated request returns the existing period. The current paid period remains eligible until its exclusive end.

Cancellation applies to the selected period. A separately prepaid future period has its own ID and end. A renewal payment confirmed after its source was canceled goes to financial review. The service performs no automatic refund. Account suspension and clinical verification remain independent checks. Subscription expiry does not cancel existing paid consultations. The business owner must resolve continuity of active care, immediate revocation, refunds and changes to prepaid plans.
