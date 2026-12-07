# Figma Design Analysis — Naillix (Second-Pass Complete Audit)

**Source:** `figma-design-new.json` (extracted to `figma_extracted/`)  
**Project Name:** Naillix  
**Last Modified:** `2026-12-05T22:41:44Z`  
**Total Pages:** 5 (0 pages skipped)

---

## 1. Complete Inventory of All 5 Figma Pages

| Folder | Figma Page Name | Top-Level Items | Scope & Coverage |
| :--- | :--- | :---: | :--- |
| `page_01` | **Finshed product** | 26 | Primary finished English mobile product (Sections 1–17), Desktop & Mobile Landing pages, and 6 Appointment Detail state frames |
| `page_02` | **Page 1** | 136 | Early `old 01..12` drafts, brand identity/logos, `_AR_DICT`, **English Web App** (Patient, Doctor, Admin), Dark mode variants, and late-stage completed flows (`18..21`, Genetic history, Account deletion, Rescheduling) |
| `page_03` | **Payment & Booking Flow** | 6 | End-to-end payment & booking flows: AI Report pay-per-unlock (149 EGP), Chat/Video consultation checkout, Clinic booking, Doctor Dashboard, Reusable Paymob components (including Aman/Masary/valU), and **Admin Portal** (Dashboard, Payments, Refunds, Settlements, Doctors, Doctor Verification) |
| `page_04` | **العربية · موبايل** | 43 | Complete Arabic RTL Mobile localization (Light & Dark), including Billing History, Invoices, Payment Card Update, Verification outcomes, Auth validation errors, Genetic history, Account deletion, and Appointment rescheduling |
| `page_05` | **العربية · ويب** | 48 | Complete Arabic RTL Web App (Light & Dark) across Patient, Doctor, and Admin portals, including Admin modals (Approve, Reject, Suspend, Refund, Add Doctor, Account Details, Patient Detail, Settlement Detail), Toasts, and Empty/Error states |

---

## 2. Screen Inventory by Role & Platform

### 2.1 Public / Guest
- **Naillix Landing Page (Desktop 1440px & Mobile 390px, EN & AR):** Overview, How it works, Care options, FAQs, Sample AI scan preview (`86%` confidence), CTA to start scan.
- **Legal & Support:** Privacy Policy, Terms of Service, Help & Support (FAQs + Chat/Email support).

### 2.2 Authentication & Onboarding (Mobile & Web, EN & AR, Light & Dark)
- Splash screens (`01..04`) & Onboarding carousel (`05..07`).
- Role selection (`I'm a patient` / `I'm a doctor`).
- Sign in (Email/Password, Remember me, Apple OAuth, Google OAuth, validation errors: wrong password, invalid email).
- Sign up (Patient & Doctor variants, T&C checkbox).
- Forgot password -> 6-digit Email OTP verification (resend, change email, expired/invalid code) -> Create new password -> Password updated.

### 2.3 Patient Flows (Mobile & Web)
- **Profile & Health Info:** Profile completion (photo, DOB, gender, allergies/conditions, inherited cardiology conditions: Hypertrophic Cardiomyopathy, Long QT Syndrome, Marfan Syndrome, Brugada Syndrome), Personal info edit, Health info edit (allergies: Penicillin, Latex, Nuts, Fragrance; conditions: Diabetes, Psoriasis, Thyroid, Anemia; current medications; notes for doctor).
- **AI Nail Scanning:** Camera permission modal -> Camera capture with real-time guidance (`Lighting`, `Focus`, `Move closer`, `1 of 3` on mobile; drag-and-drop `up to 10 photos, 10 MB each` on web) -> Photo review (retake, optional symptoms: `Pain`, `Discoloration`, `Swelling`, `Itching`, `Cracking`, `Other`, genetic diagnosis question: `Yes`/`No`/`Not sure`, optional note) -> Multi-step analyzing screen -> AI Scan Result (`Healthy`, `Monitor`, `See a doctor`, confidence %, findings, next steps) -> Full AI Report (either via `Naillix Plus` subscription or 149 EGP one-time unlock).
- **Scans History & Details:** Filterable (`All`, `Healthy`, `Monitor`, `See a doctor`, `Reviewed`, `Pending`), search by scan/date, scan details with doctor's assessment, PDF download (`Download PDF`).
- **Doctor Discovery & Booking:** Search/filter (`Top rated`, `Best price`, `Available today`), Doctor profile (verified badge, bio, experience, patient count, reviews, clinic location, fees), Choose consultation (`Video` 250 EGP, `Chat` 250 EGP, `Clinic` 500 EGP), Date & Time slot picker (Cairo GMT+2), Booking summary (attach scan, reason for visit), Paymob checkout, Booking confirmation.
- **Appointments Management:** Upcoming / Completed / Canceled lists, Appointment details (Video / Clinic / Chat), **Reschedule appointment** (Date/Time picker, 0 EGP extra charge, slot conflict handling), **Cancel appointment** (free up to 2h prior), **Rate consultation** (star rating + comment).
- **Video & Chat Consultations:** Waiting room, Live Video Call (`Connected` timer, connection lost state), Real-time Chat room (text + photo attachments, `All`/`Unread`/`Favorites` filters).
- **Subscriptions, Billing & Settings:** `Naillix Plus` (Monthly 199 EGP / Yearly 1,790 EGP), Paymob checkout (Card / Mobile Wallet / Aman·Masary·valU), Payment outcomes (Success/Failed/Cancelled with `NLX-YYYY-XXXXXX` ref), Cancel subscription, Billing history, Invoice detail & download, Update saved payment card, Notification preferences, Language (EN/AR/FR option shown in `_AR_DICT`), Dark mode, **Delete account** (password confirmation).

### 2.4 Doctor Flows (Mobile & Web)
- **Doctor Onboarding & Verification:** Professional details (photo, DOB, phone, gender, specialty, years of experience, medical degree, university) + document upload (`Medical license.pdf`, plus `National ID.jpg` & `Specialty certificate.pdf` shown in Admin verification) -> Verification status (`Pending`, `Approved`, `Rejected` / `Update your documents`).
- **Doctor Practice Activation:** `Naillix Pro` subscription (Monthly 599 EGP / Yearly 5,390 EGP) required to unlock patient scans, appointments, and messaging (`Doctor Home · Locked`).
- **Dashboard & Scan Reviews:** KPIs (Today's visits, Pending scans, Earnings this month), Pending scans review queue (`Stable`, `Critical`, `Under Observation`, `Urgent`), Compare with previous scan, Send review, **Request new photo** (reasons: `Too blurry`, `Poor lighting`, `Wrong angle`, `Nail not fully visible`, `Too far away`).
- **Consultations & Schedule:** Incoming requests (`All`, `Video`, `Chat`, `Clinic`) with patient's full AI report attached -> `Accept` / `Decline` (with reason modal) -> Schedule (`Today`, `Upcoming`, `Past`) -> Video call + **Consultation notes** (Impression: `Healthy`/`Monitor`/`See a doctor`, Follow-up: `None`/`1w`/`2w`/`1m`, patient notes) -> Clinic visit mark completed.
- **Availability, Pricing & Earnings:** Set fees (Video/Chat/Clinic), session length (`15`/`30`/`45` min), weekly working hours per day; Earnings overview (Week/Month/Year, breakdown by consultation type, next Tuesday payout to bank account) & Payment history; Doctor billing history & invoices for `Naillix Pro`.

### 2.5 Admin Flows (Web — `page_03` Section 6 & `page_05` Sections 4, 12, 18–21, 25–26)
- **Admin Dashboard:** Total payments, transactions count, success/fail/cancel rates, pending settlements, 7-day revenue chart, payment method breakdown (Cards, Wallets, Aman/Masary/valU), recent payments.
- **Payments & Refunds:** Search/filter all Paymob transactions, CSV export, Payment details timeline, **Download receipt**, **Issue refund** (returns to original method within 3 working days).
- **Settlements (Doctor Payouts):** Weekly Tuesday payout batches (`No fees deducted`), payout list, settlement detail, automatic retry of failed payouts next business day, export payouts.
- **Doctors & Verification:** Filter (`Verified`, `Pending review`, `Suspended`), **Invite / Add doctor** (sends email to set password), **Verify doctor** (inspect License, National ID, Specialty certificate + checklist -> `Approve doctor`, `Request changes`, `Reject application`), **Suspend doctor**.
- **Account & Patient Management:** View `Patient detail` (spend, scans, consultations, plan, account notes), edit `Account details` (role permissions), Admin profile, notifications, password change.

