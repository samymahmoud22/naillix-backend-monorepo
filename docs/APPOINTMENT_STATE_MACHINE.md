# Appointment state transitions

```mermaid
stateDiagram-v2
    [*] --> pending_payment: Patient books
    pending_payment --> pending_payment: Patient moves
    pending --> pending: Patient moves
    scheduled --> scheduled: Patient moves
    pending_payment --> canceled: Participant cancels or unpaid hold expires
    pending --> canceled: Participant cancels
    scheduled --> canceled: Participant cancels
    canceled --> [*]
    completed --> [*]
    declined --> [*]
```

Phase 08 creates unpaid clinic and video holds. The existing `pending` and `scheduled` states can appear in previously created or externally confirmed records. Confirmation, acceptance, completion and decline belong to the payment and consultation workflows.

Only active, future clinic and video records can move or be cancelled by a participant. A patient can move their own visit. Both participants can cancel. Moving preserves the original fee, duration and unpaid hold deadline. Every successful mutation increments the booking version. Cancellation preserves the record and visit history. A future appointment in a terminal state appears in the past filter.

A cancellation at least two hours before the start records `free_window`. A later cancellation records `policy_pending`. Both release the slot. PEND-06 governs refunds and any late charge. Losing doctor eligibility blocks creation and rescheduling. Existing participants retain access under their account permissions.
