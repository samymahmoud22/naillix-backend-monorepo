# Naillix — Flutter Mobile Frontend Handover Guide

## 1. API Contract & Artifacts

- **Base URL:** `http://127.0.0.1:3000/api/v1` (local) / `https://<api-domain>/api/v1` (staging/prod).
- **OpenAPI 3.0 Spec:** `docs/openapi-v1.json` (**146 paths / 162 operations**).
- **Postman Collection & Env:** `docs/postman/naillix-api.postman_collection.json` and `docs/postman/naillix-dev.postman_environment.json`.
- **WebSocket Endpoint:** Socket.IO at `/socket.io/` (chat & realtime notifications; authenticate via `auth: { token: "<jwt>" }`; see `docs/WEBSOCKET_EVENTS.md`).

## 2. Authentication & Session Lifecycle

1. Register (`POST /auth/register`) -> Verify 6-digit email OTP (`POST /auth/verify-email`) -> Login (`POST /auth/login`).
2. Store `accessToken` (15m) in memory and `refreshToken` in secure OS keystore (`flutter_secure_storage`).
3. On `401`, call `POST /auth/refresh` once (mutex-guarded in client; refresh tokens rotate on every use and reuse revokes the session family).
4. Account deletion (`DELETE /users/me`) requires `currentPassword` (or fresh OAuth reauthentication token for OAuth accounts).

## 3. Core Patient & Doctor Flows

- **AI Nail Scanning:** `POST /scans` (requires `Idempotency-Key` UUID header; multipart `images` up to 3 on mobile) -> poll `GET /scans/:id` -> view `doctorReviews` or `GET /scans/:id/reviews` -> download `GET /scans/:id/pdf` (requires `Naillix Plus` or per-report unlock).
- **Doctor Standalone Scan Review (`TASK-07.2`):** Verified + `Naillix Pro` doctors call `GET /doctors/me/scans/pending` and `POST /doctors/me/scans/:scanId/review` (`actionType: "clinical_review" | "retake_request"` with documented retake reason tags: `Too blurry`, `Poor lighting`, `Wrong angle`, `Nail not fully visible`, `Too far away`).
- **Booking & Consultations:** `GET /doctors` -> `GET /doctors/:id/slots` -> `POST /consultations` (`Idempotency-Key`) -> `POST /payments/checkout` -> `POST /consultations/:id/video-token` (LiveKit token, active 5 min prior) -> `POST /consultations/:id/rating`.
- **Private Media:** All avatar, scan, chat attachment, and verification document URLs are short-lived presigned URLs (`Cache-Control: private, no-store`); never cache them permanently on disk.
- **Medical Disclaimer:** Always display the `disclaimer` returned by `/scans/:id` — AI screening is informational only and not a clinical diagnosis.
