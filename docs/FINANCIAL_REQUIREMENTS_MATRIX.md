# Financial requirements and decisions

| Topic | Evidence and status | Implementation boundary |
|---|---|---|
| Earnings | Doctor dashboard and web overview, TASK-13.1 | Verified payment plus completed doctor-led clinic or video consultation. No chat billing invented |
| Tuesday preparation | FR-33 and TASK-13.1 | Weekly Tuesday, explicit cutoff required |
| Failed transfer | TASK-13.1 specifies Wednesday. FR-33 says next business day | One Wednesday recovery path for a confirmed failure in the test adapter. Holidays and provider calendar require approval |
| Period | One settlement detail illustrates 16–30 November. The task specifies weekly | Most recent elapsed Tuesday and outstanding eligible earlier entries, with recorded cutoff |
| Timezone | Project uses Cairo. No approved cutoff time | Configurable IANA zone defaults to Africa/Cairo. Blank time disables preparation |
| Transfer charge | Design says no fee deducted and FR-33 says EGP 0 | No separate transfer-fee deduction. No inference about practitioner commission |
| Platform commission | Unapproved | Preserve gross. Missing rate blocks net allocation |
| Payout minimum, holds, processing fees and tax | Unspecified | No formulas or thresholds. Real execution disabled |
| Refund allocation | Unresolved | Capture cumulative deltas and flag disputed funds. No debit or collection |
| Bank | Masked account in design and encrypted IBAN in schema. Onboarding UI absent | Encrypted doctor-only update with password check. Ownership verification unresolved |
| Approval | Narrow administrative review requested for Phase 13 | Explicit reviewer, approver and operator allowlists. No permissions by default |
| Reporting | Settlement detail, export CSV, doctor payment and payout histories | Filtered summaries, journal, batch details and limited CSV |
| Provider | PEND-05 unresolved | Test rail only. Merchant acceptance and ownership evidence required |

Reviewed the extracted text for mobile page 01 section 6, page 02 web doctor 83, admin 84, consultation payments 93, settlement detail 99, page 03 sections 4 and 6 and corresponding Arabic web flows on page 05. Source design files remain unchanged. [Traceability](REQUIREMENTS_TRACEABILITY.md) · [Requirements gaps](MISSING_REQUIREMENTS.md).
