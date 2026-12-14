# Financial reporting contract

All money is an EGP decimal string with two fractional digits. Summary reads use a repeatable-read transaction. Explicit timestamps use UTC with an inclusive lower and exclusive upper bound. Calendar views use SETTLEMENT_TIMEZONE, Monday-start reporting weeks, calendar months and calendar years. Omitted ranges select all recorded entries.

| Field | Meaning |
|---|---|
| captured | Verified consultation capture facts in the period |
| gross, clinic, video | Accruals in the period, grouped by visit type |
| commission | Posted deductions. Null if any selected accrual lacks its policy |
| pendingGross | Unallocated earnings awaiting commercial approval |
| available | Net earnings eligible for allocation before destination and administrative checks |
| allocated | Net already reserved in a batch, including failed or reviewed batches pending resolution |
| paid | Confirmed net for the selected earning cohort |
| refunded | Magnitude of refund deltas posted in the selected window |
| corrections | Signed compensating entries posted in the window |
| reviewGross | Unallocated gross under review, including corrected or refunded items |

The balance categories report the current disposition of the earnings accrued within the filter. A later payout changes that cohort's paid balance. For transactions by posting time use the journal with kind=payout or kind=refund. Never add gross to capture, or subtract a refund again from a settled transfer. The result excludes subscriptions, unverified money and clinical data.

Batch filters use creation time. A reviewer can export a single page of settlement ID, doctor UUID, scheduled date, state and net EGP. The server generates all values and journals the export. No free text, bank data, personal names, medical history or patient identifiers appear in the CSV. This is an operational report only.
