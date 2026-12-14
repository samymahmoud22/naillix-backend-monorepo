# Missing Requirements, Conflicts & Open Decisions — Naillix

This audit compares all 5 Figma pages (`page_01`–`page_05`) and distinguishes **Confirmed Design Behavior** from **Unresolved Conflicts** and **Missing Specifications**.

---

## Phase 09 decisions still required

Production video hosting/vendor approval (PEND-04), region, network/TURN behavior and physical-device validation remain open. The booked end bounds local admission. Product owners must approve overtime, no-show/clinic attendance definitions, clinical note amendments, rating moderation and standalone scan assignments. Phase 11 owns authenticated payment attestation, late-callback reconciliation and refund handling. Historical records require genuine evidence before enabling restricted clinical access.

## Phase 08 decisions still required

- PEND-06 covers the financial effect of cancellation inside two hours and the refund approval workflow. The booking journal records the time and actor.
- Product owners must define the handling of existing visits when the doctor loses eligibility, including reassignment and patient communication. Current participants can view and cancel under their normal permissions.
- Schedule exceptions, advance-booking limits, change limits and reminder timing need approved requirements before configuration or enforcement. Phase 11 owns trusted payment confirmation, and Phase 14 owns notification delivery.

## 1. Conflicting Requirements Across Figma Pages (Must Resolve Before Coding)

1. **AI Report Monetization Conflict (Subscription vs. Pay-Per-Report):**
   - `page_01` (Sec 9, 17) & `page_04` (Sec 18, 20, 34, 35): Patient subscribes to **`Naillix Plus`** (199 EGP/mo or 1,790 EGP/yr) for unlimited AI scans & full reports.
   - `page_03` (Sec 1, 5), `page_02` (Item 85) & `page_05` (Sec 5, 6): Patient gets a free scan preview and pays **149 EGP one-time** per scan to unlock the full AI report (`Unlock full report · 149 EGP`).
   - *Decision Needed:* Is Naillix using subscription-only, pay-per-report-only, or hybrid (free preview, 149 EGP single unlock OR `Naillix Plus` unlimited)?

2. **Max Photos per Nail Scan Conflict:**
   - Mobile (`page_01` Sec 2, `page_04`, `page_05` Sec 46): **3 photos max** (`Photo 1 of 3` / `3 photos`), though one notification in `page_01` Sec 7 says `Casey Smith sent 5 photos`.
   - Web (`page_02` Item 85): **`up to 10 photos, 10 MB each`** (and requires at least 3 photos from different angles).
   - *Decision Needed:* Standardize max photos per scan (e.g., min 1–3, max 10 across platforms).

3. **Doctor Verification Documents Mismatch:**
   - Doctor mobile onboarding (`page_01` Sec 6) only shows **Medical license (PDF up to 10 MB)**.
   - Admin Doctor Verification (`page_03` Sec 6 & `page_05` Sec 12) inspects **3 documents**: `Medical license.pdf`, `National ID.jpg`, and `Specialty certificate.pdf`, plus a **License number** (`page_05` Sec 25) and **License expiry date** (`page_01` Sec 7).
   - *Decision Needed:* Update doctor onboarding API/UI to collect all 3 documents, license number, and expiry date.

4. **Language Selector Options:**
   - `_AR_DICT` and Language screen mention `English`, `Arabic`, and `French` (`French` / `الفرنسية`), while Figma only has English and Arabic screens. Confirm whether `fr` is needed in backend i18n templates.

---

## 2. Missing Technical / Business Specifications (Not Shown in Figma)

1. **AI Model Contract & Hosting:**
   - Exact ML model architecture, inference hosting (FastAPI GPU container vs. cloud endpoint), supported condition taxonomy (e.g., onychomycosis, leukonychia, etc.), and whether quality-check thresholds (blur/lighting/distance) run on-device or server-side.
2. **Telehealth Video SDK:**
   - Video screens show `Start call`, `Waiting room`, `Call opens 5 minutes before the start`, `Connected · 12:48`, and `Connection lost`, but no specific vendor (LiveKit, Agora, Twilio, Daily) is named.
3. **Doctor Settlement Payout Rail:**
   - Admin `Settlements` specifies *"paid weekly every Tuesday"* to *"each doctor's bank account · No fees deducted"* with automatic next-day retry, and shows `account •••• 4821`. However:
     - There is no doctor screen to enter/edit their bank account / IBAN!
     - The bank transfer / payout provider (Paymob Payouts API, Instapay/bank batch, or manual transfer marked as paid by Admin) is not specified.
4. **Cancellation Refund Automation:**
   - Booking screens promise *"Free cancellation up to 2 hours before your appointment"*, and Admin has manual `Refund payment`. Confirm whether patient cancellations > 2h prior trigger an **automatic** Paymob refund or require Admin approval, and what happens if canceled < 2h prior.
5. **Doctor `Account Deletion` vs. Active Bookings/Settlements:**
   - What happens if a patient or doctor deletes their account while having upcoming paid consultations or pending Tuesday payouts? (Recommended: block deletion until active consultations are completed/canceled, or auto-cancel & refund.)
6. **Help & Support Chat:**
   - `Help and support` has `Chat with us · Replies in minutes` and `Email us`. Confirm whether support chat is an external widget (e.g., Intercom/Crisp/Tawk.to) or an internal ticket endpoint.

## Phase 10 decisions awaiting product approval

The permitted post-consultation messaging duration remains open. The default active window is the paid scheduled slot. The configured completion grace defaults to zero. Typing, arbitrary documents, direct scan/report references, edit/delete and medical retention need explicit contracts. Dedicated chat booking is outside TASK-10.1. Existing scan-review and retake workflow TASK-07.2 remains pending. Accepting a photo in a conversation does not implement that workflow.

## Phase 11 merchant and product decisions

Sandbox credentials, enabled Egyptian rails, public test callback, token consent and retention, merchant tax receipt requirements, late-capture compensation and cancellation refund rules await confirmation. Individual AI report pricing versus Plus entitlement, recurring billing and doctor settlement rules remain open. [Acceptance checklist](PAYMOB_SANDBOX_SETUP.md).

## Phase 12 open decisions

PEND-01 and PEND-02 remain open for standalone report sales, quotas and the commercial prices. Merchant onboarding, consent for recurring payment, reminder timing, upgrades, credits, proration, immediate termination, refund consequences and continuity of paid care after Pro expiry require decisions. Current cancellation preserves access until the exclusive end. TASK-07.2 remains pending. [Renewal rules](SUBSCRIPTION_RENEWAL_POLICY.md).

## Phase 13 open decisions

PEND-05 remains open for merchant access, payout method, beneficiary verification, bank UI, key rotation, holiday handling and transfer acceptance. The team must approve commission, actual cutoff, eligibility timing, retry timing, fees, minimums, tax treatment, negative adjustments, review release, care after Pro loss and payout restrictions for suspended accounts. Prior pending items including TASK-07.2 remain open. [Decision matrix](FINANCIAL_REQUIREMENTS_MATRIX.md).

## Phase 14 open decisions

1. **Appointment Reminder Lead Time:** `APPOINTMENT_REMINDER_LEAD_MINUTES` is unset/disabled by default. Product must approve the exact reminder lead time(s) before enabling scheduled reminders.
2. **Subscription Expiring Reminder Timing:** `SUBSCRIPTION_EXPIRING_LEAD_DAYS` is unset/disabled by default. Product must approve when renewal/expiry reminders should be dispatched.
3. **Notification Retention & Deletion Policy:** Permanent deletion of notification history is intentionally not implemented pending an approved retention period (`PEND-08`).
4. **Quiet Hours & Frequency Caps:** No unapproved quiet-hour windows or marketing campaign rules have been invented.
5. **Firebase Live Push Provisioning:** Real Android/iOS push delivery requires provisioning a Firebase project, Service Account / ADC credentials, and APNs key (`FCM=PENDING_CONFIGURATION`). See [Notification Reminder Policy](NOTIFICATION_REMINDER_POLICY.md) and [Notification Requirements Matrix](NOTIFICATION_REQUIREMENTS_MATRIX.md).

## Phase 15 open decisions & production blockers

1. **Administrator MFA:** TOTP / WebAuthn MFA for administrator accounts is not yet implemented and is tracked as a mandatory production release blocker.
2. **Suspension Follow-Up Automation:** Suspending an account intentionally preserves medical/financial records and flags open paid consultations or pending settlements for manual administrative review rather than auto-cancelling or confiscating funds. Product must confirm final compensation/cancellation rules.
3. **Consolidated Release Blocker Register:** All open requirements from Phases 01–15 are consolidated in [PRODUCTION_RELEASE_BLOCKERS.md](PRODUCTION_RELEASE_BLOCKERS.md).

## Phase 16 security reassessment
- **Admin MFA (`BLK-04`):** Implemented & verified locally (RFC 6238 TOTP + recovery codes + step-up guard). Set `ADMIN_MFA_REQUIRED=true` in production.
- **OAuth Deletion Re-Auth (`TASK-04.3` / `BLK-03`):** Implemented & verified locally with mocked OIDC verifiers; external live Google/Apple verification awaits `TASK-03.3` credentials.
- **Malware Scanner (`BLK-05`):** Implemented real ClamAV `INSTREAM` adapter + EICAR rejection + fail-closed `503`; production `clamd` sidecar deployment remains Phase 18 work.
- **`TASK-07.2` (Standalone Doctor Scan Review & Retake):** Explicitly preserved as open functional scope (not silently removed or marked done). See [PRODUCTION_RELEASE_BLOCKERS.md](PRODUCTION_RELEASE_BLOCKERS.md).
