# API Endpoints — Naillix (Second-Pass Audited)

Base URL: `/api/v1`

---

## 1. Auth, OAuth, Sessions & Account Lifecycle
| Method | Endpoint | Auth / Role | Description |
| :--- | :--- | :--- | :--- |
| `POST` | `/auth/register` | Public | Register `patient` or `doctor` (never `admin`); hashes password (Argon2id) and sends 6-digit email OTP |
| `POST` | `/auth/verify-email` | Public | Verify single-use 6-digit email OTP (`purpose=email_verify`) |
| `POST` | `/auth/resend-otp` | Public | Resend 6-digit verification or password-reset OTP (cooldown & hourly rate limited) |
| `POST` | `/auth/login` | Public | Email + password sign in (`rememberMe` flag) -> short-lived JWT access + rotating refresh token |
| `POST` | `/auth/refresh` | Public | Transaction-safe refresh token rotation with reuse detection & family invalidation |
| `POST` | `/auth/forgot-password` | Public | Request 6-digit password reset OTP (`purpose=password_reset`, enumeration-resistant) |
| `POST` | `/auth/verify-reset-otp` | Public | Exchange valid 6-digit password reset OTP for a short-lived single-use `resetToken` |
| `POST` | `/auth/reset-password` | Public | Reset password via `resetToken` (or `email` + `code`), enforcing `password_history` & revoking all sessions |
| `POST` | `/auth/oauth/google` | Public | Sign in / register via Google OAuth RS256 ID token (`PENDING_CONFIGURATION` until `GOOGLE_CLIENT_ID` set) |
| `POST` | `/auth/oauth/apple` | Public | Sign in / register via Apple Sign In RS256 ID token (`PENDING_CONFIGURATION` until `APPLE_SERVICE_ID` set) |
| `POST` | `/auth/change-password` | Authenticated | Change password (requires `currentPassword`), enforces `password_history`, revokes active sessions |
| `POST` | `/auth/logout` | Authenticated | Revoke current session and blacklist current JWT `jti` |
| `POST` | `/auth/logout-all` | Authenticated | Sign out from all devices (revokes all user refresh tokens & active access tokens) |
| `GET` | `/auth/me` | Authenticated | Get current authenticated user safe profile, phone, avatar & doctor verification status *(reused by Phase 04)* |
| `GET` | `/auth/sessions` | Authenticated | List active non-revoked sessions across devices for current user |
| `DELETE` | `/auth/sessions/:sessionId` | Authenticated | Revoke a specific active session belonging to current user |
| `PATCH` | `/users/me` | Authenticated | Update personal info (`fullName`, `phone`, `locale`, `timezone`); rejects immutable fields (`email`, `role`, `status`) |
| `PATCH` | `/users/me/avatar` | Authenticated | Update profile picture metadata (`storageKey`, `mimeType`, `fileSizeBytes`) via deferred storage port |
| `PATCH` | `/users/me/preferences` | Authenticated | Update language (`en`, `ar`, `fr`) & IANA timezone preferences |
| `GET` | `/users/me/notification-preferences` | Authenticated | Retrieve current user's role-scoped notification preferences (`securityAndPaymentAlerts` always `true`) |
| `PUT` | `/users/me/notification-preferences` | Authenticated | Update role-permitted notification toggles (`patient`/`doctor`/`admin` field boundaries enforced) |
| `DELETE` | `/users/me` | Authenticated | Permanent account deletion (requires `currentPassword`, blocks active bookings, anonymizes PII, revokes sessions) |

## 2. Patient Profile & Health Info
| Method | Endpoint | Auth / Role | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/patients/me` | Patient | Profile, health info, and live counts (scans, doctors, consultations) |
| `PUT` | `/patients/me` | Patient | Update personal & health info (DOB, gender, allergies, conditions, inherited cardiology conditions, meds, doctor notes) |
| `POST` | `/patients/me/avatar` | Patient | Upload profile photo |

## 3. AI Nail Scans & Reports
| Method | Endpoint | Auth / Role | Description |
| :--- | :--- | :--- | :--- |
| `POST` | `/scans` | Patient | Upload 1–3 (mobile) or 1–10 (web) nail photos + symptoms + genetic flag + note; runs quality gate & AI inference |
| `GET` | `/scans` | Patient | List/search scans (`status=healthy|monitor|see_a_doctor|reviewed|pending`, `q=`) |
| `GET` | `/scans/:id` | Patient / Linked Doctor | Get scan details, photos (pre-signed URLs), AI preview or full report, and doctor review |
| `GET` | `/scans/:id/pdf` | Patient | Download full AI scan report as PDF (requires `Naillix Plus` or 149 EGP report unlock) |
| `DELETE` | `/scans/:id` | Patient | Delete scan from patient history |

## 4. Doctors Directory, Profile, Availability & Scan Reviews
| Method | Endpoint | Auth / Role | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/doctors` | Authenticated | Search verified & `Naillix Pro`-active doctors (`q=`, `specialty=`, `sort=top_rated|best_price`, `availableToday=true`) |
| `GET` | `/doctors/:id` | Authenticated | Public doctor profile, clinic info, fees, reviews, and available slots (`?date=YYYY-MM-DD`) |
| `GET` | `/doctors/me` | Doctor | Doctor dashboard KPIs, verification status, subscription status, profile |
| `PUT` | `/doctors/me` | Doctor | Update professional & clinic profile |
| `POST` | `/doctors/me/documents` | Doctor | Upload verification docs (`medical_license`, `national_id`, `specialty_certificate`) |
| `PUT` | `/doctors/me/availability` | Doctor | Set consultation prices (`video`, `chat`, `clinic`), session length (`15|30|45`), and weekly hours |
| `GET` | `/doctors/me/scans/pending` | Doctor (Verified+Pro) | List patient scans queued for review |
| `POST` | `/doctors/me/scans/:scanId/review` | Doctor (Verified+Pro) | Submit clinical review OR request new photo (`reasons[]`, `message`) |
| `GET` | `/doctors/me/earnings` | Doctor (Verified+Pro) | Earnings overview (`period=week|month|year`), breakdown by type, next Tuesday payout |
| `GET` | `/doctors/me/payments` | Doctor (Verified+Pro) | Doctor consultation payment history |

## 5. Consultations, Rescheduling, Video & Ratings
| Method | Endpoint | Auth / Role | Description |
| :--- | :--- | :--- | :--- |
| `POST` | `/consultations` | Patient | Book consultation (`video`, `chat`, `clinic`) with optional `scanId` & `reason`; returns Paymob checkout session |
| `GET` | `/consultations` | Patient / Doctor | List consultations (`type=`, `status=`, `timeframe=today|upcoming|past`) |
| `GET` | `/consultations/:id` | Patient / Doctor | Appointment details (including full AI scan analysis for doctor) |
| `POST` | `/consultations/:id/reschedule` | Patient | Reschedule Video/Clinic appointment (`newScheduledAt`); returns `409 Conflict` if slot taken; `0 EGP` extra fee |
| `POST` | `/consultations/:id/cancel` | Patient / Doctor | Cancel appointment (checks 2-hour free cancellation policy) |
| `POST` | `/consultations/:id/accept` | Doctor (Verified+Pro) | Accept pending consultation request |
| `POST` | `/consultations/:id/decline` | Doctor (Verified+Pro) | Decline pending consultation request (triggers refund eligibility) |
| `POST` | `/consultations/:id/notes` | Doctor (Verified+Pro) | Save consultation notes (`impression`, `followUpInterval`, `notesForPatient`) and mark completed |
| `POST` | `/consultations/:id/video-token` | Patient / Doctor | Generate telehealth video room token (active 5 min before `scheduledAt`) |
| `POST` | `/consultations/:id/rating` | Patient | Submit star rating (1–5) + comment for completed consultation |

## 6. Real-Time Messaging & Notifications
| Method | Endpoint | Auth / Role | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/conversations` | Patient / Doctor | List conversations (`filter=all|unread|favorites`, `q=`) |
| `GET` | `/conversations/:id/messages` | Patient / Doctor | Paginated messages |
| `POST` | `/conversations/:id/messages` | Patient / Doctor | Send text or image attachment (e.g., retaken nail photo) |
| `PATCH` | `/conversations/:id/favorite` | Patient / Doctor | Toggle favorite flag |
| `POST` | `/conversations/:id/read` | Patient / Doctor | Mark messages as read |
| `GET` | `/notifications` | Authenticated | List notifications (`filter=all|unread`) |
| `POST` | `/notifications/read-all` | Authenticated | Mark notifications as read |
| `GET` / `PUT` | `/notifications/preferences` | Authenticated | Get / update notification channel toggles |

## 7. Subscriptions, Paymob Payments & Billing
| Method | Endpoint | Auth / Role | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/plans` | Public | List plans (`Naillix Plus`: 199/mo, 1,790/yr; `Naillix Pro`: 599/mo, 5,390/yr; `AI Report`: 149 EGP one-time) |
| `GET` | `/subscriptions/me` | Patient / Doctor | Current subscription status, renewal date, saved card |
| `POST` | `/subscriptions/cancel` | Patient / Doctor | Cancel subscription (retains access until `currentPeriodEnd`) |
| `PUT` | `/subscriptions/me/payment-method` | Patient / Doctor | Update saved Paymob tokenized card for auto-renewals |
| `GET` | `/billing/invoices` | Patient / Doctor | List subscription billing history |
| `GET` | `/billing/invoices/:id` | Patient / Doctor | Get invoice detail (`NLX-2026-1127`) or download PDF |
| `POST` | `/payments/checkout` | Patient / Doctor | Initiate Paymob payment (`bank_card`, `mobile_wallet`, `aman`, `masary`, `valu`) |
| `POST` | `/payments/paymob/webhook` | Paymob Server | HMAC-verified, idempotent payment/refund webhook |
| `GET` | `/payments/:referenceCode` | Authenticated | Payment outcome & receipt (`NLX-2026-004871`) |

## 8. Admin Portal
| Method | Endpoint | Auth / Role | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/admin/dashboard` | Admin | KPIs (total payments, txn count, success rate, pending settlements, 7-day revenue, method split) |
| `GET` | `/admin/payments` | Admin | Paginated Paymob transactions (`q=`, `method=`, `status=`) |
| `GET` | `/admin/payments/export` | Admin | Export transactions as CSV |
| `GET` | `/admin/payments/:id` | Admin | Full payment timeline, patient/doctor info, receipt |
| `POST` | `/admin/payments/:id/refund` | Admin | Trigger Paymob refund to original payment method |
| `GET` | `/admin/settlements` | Admin | List weekly Tuesday doctor payout batches |
| `GET` | `/admin/settlements/:id` | Admin | Settlement batch details & included consultations |
| `GET` | `/admin/doctors` | Admin | List doctors (`status=verified|pending_review|suspended`, `q=`) |
| `POST` | `/admin/doctors/invite` | Admin | Invite doctor by email (sends onboarding/password setup link) |
| `GET` | `/admin/doctors/:id` | Admin | Doctor details & submitted verification documents |
| `POST` | `/admin/doctors/:id/verify` | Admin | Decision: `approve`, `request_changes`, or `reject` (notifies doctor via email) |
| `POST` | `/admin/doctors/:id/suspend` | Admin | Suspend / reactivate doctor account |
| `GET` | `/admin/patients/:id` | Admin | View patient profile, spend, scans, consultations, notes |
| `PATCH` | `/admin/accounts/:id` | Admin | Update account role/status permissions |

