# Naillix Backend — External Services Setup Guide

| Service | Purpose | Current Status | Required Environment Variables | Verification Requirement |
| :--- | :--- | :--- | :--- | :--- |
| **Paymob** | Card, Mobile Wallet, Aman/Masary/valU checkout & refunds | `PENDING_CONFIGURATION` | `PAYMOB_API_KEY`, `PAYMOB_HMAC_SECRET`, `PAYMOB_INTEGRATION_ID_*`, `PAYMOB_IFRAME_ID` | Live sandbox/production webhook HMAC & refund test |
| **Firebase Cloud Messaging (FCM)** | Mobile push notifications (iOS/Android) | `PENDING_CONFIGURATION` | `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY` | Live push delivery to physical test device |
| **Google OAuth** | Patient/Doctor Sign in with Google | `PENDING_CONFIGURATION` (`TASK-03.3`) | `GOOGLE_CLIENT_ID` | Live RS256 ID token login + reauth deletion test |
| **Apple Sign In** | Patient/Doctor Sign in with Apple | `PENDING_CONFIGURATION` (`TASK-03.3`) | `APPLE_SERVICE_ID` | Live Apple ID token login + reauth deletion test |
| **LiveKit + TURN** | Telehealth audio/video consultations | Local LiveKit verified; production TURN `PENDING_CONFIGURATION` | `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | Cross-NAT WebRTC call via TLS/TURN |
| **Transactional SMTP** | OTP, password reset, doctor verification, receipts | Local Mailpit verified; prod SMTP `PENDING_CONFIGURATION` | `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` | SPF/DKIM/DMARC deliverability check |
| **Doctor Payout Rail** | Automated Tuesday bank settlements | `PENDING_PROVIDER_CONFIGURATION` | Provider-specific payout API credentials | Banking partner onboarding + test payout |
| **ClamAV Engine** | Fail-closed malware scanning of uploads | Adapter verified; real `clamav/clamav:1.4` container `PENDING_INFRASTRUCTURE_VERIFICATION` | `MALWARE_SCAN_ENABLED=true`, `CLAMAV_HOST`, `CLAMAV_PORT` | EICAR + clean file test on Linux CI/staging host |
