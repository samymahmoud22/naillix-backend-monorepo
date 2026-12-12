# Clinical messaging

A patient and their assigned doctor share one thread per pair. Open it using a consultation ID. The server resolves both people. Each operation requires a currently eligible consultation for that pair. A subsequent eligible visit with the same doctor restores access to their shared thread. The active slot starts at the stored scheduled time and ends after the booked duration. Completed care has a configurable follow-up window, disabled by default.

Both accounts need active status and verified email. The doctor also needs verified credentials and current Naillix Pro entitlement. A scheduled or eligible completed visit must have a successful, timely, fully verified payment from that patient covering the exact fee with zero refund. Pending, declined and canceled visits grant no access. This module consumes care and payment evidence from the existing modules.

## REST contract

All paths below use `/api/v1/conversations` as the base and require a patient or doctor bearer token. Swagger is available at `/api/docs` when enabled.

| Method | Relative path | Input and response |
|---|---|---|
| POST | / | `{consultationId}` returns `{id}` for the new or existing pair |
| GET | / | Optional `q` matches the peer name. `filter=all, unread, favorites` selects one filter. Pass the returned opaque `cursor` with the same query. Returns `{items,nextCursor}` |
| GET | /:id | ID, peer ID and name, favorite, unread, latest text preview (120 characters), image flag, last sequence, activity timestamp |
| PATCH | /:id/favorite | `{favorite: true/false}` sets only the caller's flag and returns the thread ID |
| GET | /:id/messages | Latest page, or exclusive `before` / `after` message UUID. Each response is chronological. Returns `{items,hasMore}` |
| POST | /:id/messages | JSON with `clientMessageId` and `body`, or multipart with that ID, one `image` and optional caption. Returns `{message,replay}` |
| POST | /:id/read | `{messageId}` marks incoming messages through the specified incoming message. Returns `{through,changed}` |
| GET | /:id/messages/:messageId/attachment | Returns `{url,expiresInSec}` after checking the current relationship, message, folder and object owner |

Both lists accept `limit=1..100`, default 30. Refresh the first conversation page when activity changes. Its ordering is a live view. History cursors are immutable. The latest list preview is private clinical text for this authenticated screen. The domain events intended for notifications contain identifiers only.

## Design evidence and boundaries

The extracted Patient Messages and Doctor Schedule/Messages sections of page 01 show search, unread indicators, favorites, timestamps, photo requests, delivery status and online/last seen. FR-24 confirms text and photos. The reviewed screens and FR-24 provide no contract for a typing indicator, generic documents, recording, message editing/deletion or direct AI-report sharing. These features remain pending product decisions. Existing authorized scan/report endpoints continue to govern those resources. Dedicated chat booking and external payment confirmation remain separate from opening an eligible relationship. For local verification use synthetic visits in the isolated suite.

See [socket events](WEBSOCKET_EVENTS.md), [delivery and recovery](MESSAGE_DELIVERY_FLOW.md), [privacy controls](CHAT_SECURITY.md), [Flutter integration](CHAT_FLUTTER_INTEGRATION.md) and [multi-instance operation](CHAT_SCALING_ARCHITECTURE.md).
