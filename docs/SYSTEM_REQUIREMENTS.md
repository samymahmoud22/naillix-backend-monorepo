# System Requirements — Naillix (Second-Pass Audited)

All requirements below are categorized as **Confirmed** (explicitly present in the 5 Figma pages) or **Assumed / Inferred** (required technically or to resolve cross-page conflicts).

---

## 1. Functional Requirements

### 1.1 Authentication, Identity & Account Lifecycle
- **FR-01 [Confirmed]:** Users register with email, password, full name, and single role (`patient` or `doctor`), accepting Terms of Service and Privacy Policy.
- **FR-02 [Confirmed]:** Support Email/Password sign-in (with `Remember me`), **Apple OAuth**, and **Google OAuth**.
- **FR-03 [Confirmed]:** Support 6-digit Email OTP verification (for registration email verification and password reset), including OTP resend and expiry validation.
- **FR-04 [Confirmed]:** Support Forgot Password, Reset Password (rejecting reuse of previous password / mismatched confirmation), and Change Password (requires current password).
- **FR-05 [Confirmed]:** Support **Account Deletion**: requires current password confirmation, async deletion/deactivation, immediate sign-out, and blocking future login.
- **FR-06 [Confirmed]:** Support multi-language preference (`en`, `ar`, and `fr` listed in language selector) and Cairo timezone (`Africa/Cairo`, GMT+2) formatting.

### 1.2 Patient Profile & Health Information
- **FR-07 [Confirmed]:** Patients manage personal info (avatar, full name, phone; email change restricted to support) and health info (DOB, gender, allergies: Penicillin/Latex/Nuts/Fragrance/custom, medical conditions: Diabetes/Psoriasis/Thyroid/Anemia/custom, inherited cardiology conditions: Hypertrophic Cardiomyopathy/Long QT Syndrome/Marfan Syndrome/Brugada Syndrome, current medications, notes for doctor).
- **FR-08 [Confirmed]:** Patient profile displays live counts for Scans, Doctors consulted, and Consultations.

### 1.3 AI Nail Scanning, Quality Gate & History
- **FR-09 [Confirmed]:** Patients upload/capture nail photos (up to **3 photos** on mobile; up to **10 photos**, max **10 MB each**, JPG/PNG on web).
- **FR-10 [Confirmed]:** System runs an image quality check (blur, lighting, focus, distance) and rejects unreadable photos with an actionable retake error (`We could not analyze this scan` / `Photo too blurry`).
- **FR-11 [Confirmed]:** Patients may attach optional symptoms (`Pain`, `Discoloration`, `Swelling`, `Itching`, `Cracking`, `Other`), genetic diagnosis context (`Yes`, `No`, `Not sure`), and a free-text note.
- **FR-12 [Confirmed]:** AI analysis returns triage status (`Healthy`, `Monitor`, `See a doctor`), confidence score (e.g., `86%`), detected conditions with match percentages (e.g., `Possible onychomycosis · 82%`), severity/findings, care plan, and next steps, with mandatory medical disclaimer.
- **FR-13 [Confirmed]:** Patients can view, search, filter (`All`, `Healthy`, `Monitor`, `See a doctor`, `Reviewed`, `Pending`), download PDF, attach to consultations, or delete scans from history.

### 1.4 Doctor Onboarding, Verification, Availability & Reviews
- **FR-14 [Confirmed]:** Doctors submit personal + professional info (specialty, years of experience, medical degree, university, clinic name/address, license number/expiry) and verification documents (`Medical license.pdf` up to 10 MB, plus `National ID.jpg` and `Specialty certificate.pdf`).
- **FR-15 [Confirmed]:** Doctor accounts pass through `pending` -> `verified` / `changes_requested` / `rejected` / `suspended`. Unverified or `Naillix Pro`-inactive doctors cannot receive scans or bookings.
- **FR-16 [Confirmed]:** Doctors configure consultation pricing (Video, Chat, Clinic), session duration (`15`, `30`, `45` min), and weekly availability schedule per day of week.
- **FR-17 [Confirmed]:** Doctors view pending patient scans, compare with a patient's previous scan, send clinical reviews, or **Request a new photo** (tagged reasons: `Too blurry`, `Poor lighting`, `Wrong angle`, `Nail not fully visible`, `Too far away`).

### 1.5 Consultations, Booking, Rescheduling & Ratings
- **FR-18 [Confirmed]:** Patients browse/search verified doctors (`Top rated`, `Best price`, `Available today`), view doctor profiles/reviews, and book **Video** (250 EGP default), **Chat** (250 EGP default), or **Clinic** (500 EGP default) consultations, optionally attaching a scan.
- **FR-19 [Confirmed]:** Doctors view incoming requests (including the patient's **full AI analysis**, even if the patient has not unlocked the paid report) and `Accept` or `Decline` (with reason).
- **FR-20 [Confirmed]:** Patients can **Reschedule** confirmed Video or Clinic appointments to a new available slot with **0 EGP additional payment**; concurrent slot collisions must return a conflict error without modifying the existing appointment.
- **FR-21 [Confirmed]:** Patients can **Cancel** appointments (free cancellation up to **2 hours** before start time).
- **FR-22 [Confirmed]:** Doctors join telehealth video calls (call window opens 5 min before start), record structured **Consultation Notes** (Impression: `Healthy`/`Monitor`/`See a doctor`, Follow-up: `None`/`1 week`/`2 weeks`/`1 month`, patient notes), and mark clinic visits as completed.
- **FR-23 [Confirmed]:** Patients can submit a star rating + optional comment after a consultation (`Rate consultation`).

### 1.6 Real-Time Messaging & Notifications
- **FR-24 [Confirmed]:** Real-time 1:1 messaging between patients and doctors supporting text and image attachments (e.g., retaken nail photos), online/last-seen presence, read receipts, search, and `All`/`Unread`/`Favorites` filters.
- **FR-25 [Confirmed]:** In-app notification center (`All`, `Unread`) and configurable notification preferences per role (appointment reminders, doctor replies, scan results, plan reminders, consultation requests, settlement updates, admin alerts); security and payment notices remain locked ON.

### 1.7 Subscriptions, Pay-Per-Report, Paymob & Billing
- **FR-26 [Confirmed — Conflict Noted]:** Two AI monetization models appear in Figma:
  - *Model A (`page_01`/`page_04`):* Patient `Naillix Plus` subscription (199 EGP/mo, 1,790 EGP/yr) unlocks unlimited scans & full AI results.
  - *Model B (`page_03`/`page_05`/`page_02`):* Free scan preview + one-time **149 EGP** unlock per full AI report.
  - Backend must support a unified entitlement check (`hasActivePlusSubscription || isReportUnlocked`).
- **FR-27 [Confirmed]:** Doctor `Naillix Pro` subscription (599 EGP/mo, 5,390 EGP/yr) activates doctor practice.
- **FR-28 [Confirmed]:** Payments powered by **Paymob**: Bank card (`Visa`, `Mastercard`, `Meeza`), Mobile wallets (`Vodafone Cash`, `Orange Cash`, `Etisalat Cash`, `WE Pay`), and `Other` (`Aman`, `Masary`, `valU`).
- **FR-29 [Confirmed]:** Track payment statuses (`pending`, `processing`, `successful`, `failed`, `cancelled`, `refunded`) with unique reference IDs (`NLX-YYYY-XXXXXX`), billing history, downloadable invoices (`NLX-YYYY-NNNN` / `NLX-PRO-YYYY-NNNN`), and saved card updates.
- **FR-30 [Confirmed]:** Subscription cancellation retains access until `current_period_end` with no further auto-charges.

### 1.8 Admin Portal & Doctor Settlements
- **FR-31 [Confirmed]:** Admin dashboard displays payment metrics, 7-day revenue, method breakdown, and CSV export.
- **FR-32 [Confirmed]:** Admin can inspect payment timelines, download receipts, and **Issue refunds** via Paymob (within 3 working days, 0 EGP platform fee).
- **FR-33 [Confirmed]:** Admin manages weekly **Doctor Settlements** (paid every **Tuesday** to doctor's bank account, 0 EGP fee deducted, failed payouts retried automatically next business day).
- **FR-34 [Confirmed]:** Admin manages doctor accounts: **Invite/Add doctor** (email invite to set password & start verification), **Verify doctor** (approve, request changes, reject), **Suspend doctor**, and inspect **Patient details** & **Account permissions**.

---

## 2. Non-Functional Requirements
- **NFR-01 [Confirmed/Regulatory]:** End-to-end TLS encryption in transit; encrypted private storage at rest for nail images and medical/ID documents.
- **NFR-02 [Confirmed from UI copy]:** AI scan analysis target latency ~10 seconds or less; synchronous API p95 < 300ms.
- **NFR-03 [Assumed]:** Strict idempotency on Paymob webhooks and double-booking prevention via database-level slot locks/constraints.
- **NFR-04 [Confirmed]:** All AI outputs and UI responses must include non-diagnostic medical disclaimer metadata.

