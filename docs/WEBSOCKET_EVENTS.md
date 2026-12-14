# Chat socket events

Connect to the Socket.IO namespace `/chat` using the WebSocket transport, standard Engine.IO path `/socket.io/`, and handshake auth `{"token":"<access JWT>"}`. Browser origins use the API allowlist. A rejected handshake emits `connect_error`. Refresh through the existing HTTPS auth flow and reconnect with a fresh access token. A server disconnect requires an explicit client reconnect.

Every input is one strict JSON object. Identifiers are UUIDs. The acknowledgement callback receives `{ok:true,data}` or `{ok:false,status}`. Without a callback, a rejected command emits `chat:error`. Validation uses 400, missing membership/permissions 403 or 404, conflicting reuse 409 and quota exhaustion 429. A lost authentication session closes the connection. Treat absence of an acknowledgement as indeterminate.

| Client event | Required fields | Successful data |
|---|---|---|
| conversation:join | conversationId | conversationId, online, lastSeen for the other participant |
| conversation:leave | conversationId | conversationId |
| presence:get | conversationId | Peer status for a joined and currently eligible room |
| message:send | conversationId, clientMessageId, body | message, replay |
| message:delivered | conversationId, messageId | through sequence, changed row count |
| message:read | conversationId, messageId | through sequence, changed row count |

The send and receipt commands require a joined room. Use HTTP multipart for photos. Body length is 1–4000 after trimming. Persistent signed S3 links and extra client fields are rejected.

| Server event | Payload |
|---|---|
| message:created | The committed message |
| message:delivered / message:read | Current message at the receipt cursor. Apply to incoming messages from that sender up to its sequence |
| conversation:updated | conversationId. Refresh the authorized detail/list endpoint |

A message contains `id, conversationId, clientMessageId, senderId, sequence, body, hasImage, createdAt, deliveredAt, isRead, readAt`. Dates travel as ISO strings. Body, receipt timestamps and legacy client IDs may be null. Never infer a missing timestamp from creation time. Presence expires and lastSeen may be null. Listen before joining, deduplicate by server ID and recover gaps over REST. Only authorized joined sockets receive events. Clients on a list screen should refresh on entry, reconnect and foreground.

---

# Notification socket events (`/notifications`)

Connect to the Socket.IO namespace `/notifications` using the WebSocket transport, standard Engine.IO path `/socket.io/`, and handshake auth `{"token":"<access JWT>"}`. The namespace shares `ChatIoAdapter` and the Redis pub/sub adapter for multi-instance fan-out. Every authenticated socket joins only its own server-assigned room (`user:<userId>`); clients cannot join arbitrary rooms. Sessions are periodically revalidated against PostgreSQL; revoked, suspended, or deleted accounts are disconnected automatically.

| Server event | Payload | Notes |
|---|---|---|
| `notification:created` | `id`, `category`, `type`, `title`, `body`, `resourceType`, `resourceId`, `deepLink`, `isRead`, `readAt`, `createdAt`, `unreadCount` | Privacy-safe localized copy only; never contains raw medical diagnoses, chat message text, OTPs, tokens, or presigned URLs. |
| `notification:read` | `notificationId` (or `null` when mark-all-read), `readAt`, `unreadCount` | Synchronizes read state across all connected devices/tabs for the same user. |
| `notification:unread_count` | `unreadCount` | Emitted on initial connection and after state transitions so badges stay accurate. |

Clients must deduplicate by `id` and resync via `GET /api/v1/notifications` and `GET /api/v1/notifications/unread-count` after reconnect or app foreground.
