# Consultation state and payment eligibility

```mermaid
stateDiagram-v2
    [*] --> pending_payment: booking
    pending_payment --> canceled: unpaid hold expires
    pending_payment --> pending: Phase 11 verified payment
    pending --> scheduled: assigned doctor accepts
    pending --> declined: assigned doctor declines
    scheduled --> scheduled: first clinical start recorded
    scheduled --> completed: finalize notes after start
    pending --> canceled: participant cancellation
    scheduled --> canceled: eligible future cancellation
```

Provider joins, disconnects and room termination record transport activity. The doctor completes the visit through the notes command. Clinical start has a timestamp on the existing scheduled state. Legacy records may have null timestamps. The doctor can finish notes after the booked end for an already-started visit.

The service locks the consultation, checks the current status and obtains shared locks on doctor eligibility and matching payment evidence. A completed visit and its note commit together. Notes, completion and rating-request events share that commit. Acceptance writes a scheduled event. Provisioning a room instance creates one ready event. The existing audit journal supplies durable identifiers for a future delivery worker.

Clinical actions require a successful ledger payment for the same patient, consultation and original decimal amount, a provider transaction reference, zero refunded amount, and a server-attested verification time. If a booking has a hold deadline, verification must fall on or before it. Pending-payment, cancelled and declined records cannot start. Historical successful payments without trustworthy verification evidence require reconciliation by the payment owner.

Phase 11 owns authenticated callback verification, transition to pending and reconciliation after the hold expires. Phase 09 supplies the read-side check and tests late verification. No clinical or booking command writes a payment proof. ADR-002 supplies the 15-minute default. Configuring BOOKING_HOLD_MINUTES affects newly created holds. Existing deadlines remain attached to their bookings.

The documented video opening is five minutes early. Local development closes new admission at the stored end and permits clinical start inside the booked interval. Production grace periods, no-show classification and overtime policy await product approval.
