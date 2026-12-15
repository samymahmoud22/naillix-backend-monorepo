# WebSocket Performance & Multi-Instance Report — Phase 17

- **Two-Process Redis Pub/Sub Verification (`scripts/verify-notification-processes.cjs`):**
  - Spawned 2 independent built NestJS API processes (`nodeA`, `nodeB`) connected via `@socket.io/redis-adapter` on isolated Redis DB 1.
  - Verified authenticated cross-instance `notification:read` delivery with **`bystanderLeakCount: 0`** (strict room isolation).
- **Concurrent Unauthorized Handshake Load (`scripts/verify-phase17-performance-and-backup.cjs`):**
  - 20 concurrent `/notifications` WebSocket clients with invalid JWTs -> **20/20 rejected** cleanly in **43.2 ms** total.
- **Chat E2E & Integration (`chat.int-spec.ts`, `chat.e2e-spec.ts`):** Verified authenticated room membership, message ordering, read receipts, private S3 image attachments, and offline gap recovery.
- **Limitation:** `artillery` was not installed on the local Windows host; high-fanout (500+ concurrent sockets) load testing belongs to Phase 18 staging validation.
