# WebSocket Security Review (`/chat` & `/notifications`) — Naillix

- **Shared Adapter:** Both `/chat` (`ChatGateway`) and `/notifications` (`NotificationsGateway`) share `ChatIoAdapter` (`@socket.io/redis-adapter`) with Redis pub/sub fan-out and CORS allowlist enforcement.
- **Authentication & Room Isolation:**
  - Handshake authenticates HS256 JWT access tokens via `JwtAuthGuard.authenticate` (validating signature, issuer, audience, expiration, Redis revocation, active DB session, and non-suspended/non-deleted user status).
  - `/chat` enforces strict conversation membership before `conversation:join`, `message:send`, and receipts; `/notifications` assigns each socket exclusively to server-controlled `user:<userId>`.
- **Session Revocation Window:** Both gateways run periodic session revalidation against PostgreSQL/Redis and immediately disconnect revoked, suspended, or deleted sessions. Multi-instance delivery and zero cross-user leakage (`bystanderLeakCount: 0`) are verified by `scripts/verify-notification-processes.cjs` and `scripts/verify-chat-processes.cjs`.
- **Rate Limits & Packet Caps:** Engine.IO `maxHttpBufferSize` capped (`CHAT_PACKET_BYTES`, default 32 KiB); per-IP connect limits and per-user join/send/invalid-command limits enforced in Redis.
- **Documented Race Limitation:** Between a logout/suspension and the next revalidation tick, an already-connected socket could receive an in-flight event if no explicit disconnect message arrives; future Phase 17/18 optimization may broadcast a Redis revocation pub/sub event to force sub-second disconnect across all API nodes.
