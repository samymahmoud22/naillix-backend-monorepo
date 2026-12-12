# Flutter integration example

Use the existing HTTPS authentication and conversation endpoints. Register socket handlers before connecting. Keep credentials in the app's secure credential store. The example assumes `socket_io_client` and an application function to merge messages by thread and sequence.

```dart
import 'package:socket_io_client/socket_io_client.dart' as io;

final socket = io.io('$apiOrigin/chat', io.OptionBuilder()
    .setTransports(['websocket'])
    .disableAutoConnect()
    .enableForceNew()
    .setAuth({'token': accessToken})
    .build());
socket.on('message:created', (message) => mergeCommitted(message));
socket.on('message:read', (cursor) => mergeReadReceipt(cursor));
socket.on('message:delivered', (cursor) => mergeDeliveryReceipt(cursor));
socket.onConnect((_) {
  socket.emitWithAck('conversation:join', {'conversationId': threadId},
      ack: (result) async {
    if (result['ok'] == true) await syncHistoryAfterCheckpoint(threadId);
  });
});
socket.connect();
```

Send a draft with `socket.emitWithAck('message:send', {'conversationId': threadId, 'clientMessageId': draftUuid, 'body': text}, ack: handleSendResult)`. A successful ack returns `data.message`. Retain the same draft UUID across timeouts. Merge an echoed event and its ack only once. A 409 requires resolving the draft conflict. Send `message:delivered` after receiving and storing the message locally. Send `message:read` when the user actually displays it.

When a token expires, refresh over HTTPS, dispose the previous socket and create a fresh one with the new token. When the view closes, leave the room and dispose listeners. Secure cached clinical data according to the app's device policy. Upload a photo via authenticated multipart HTTP and fetch the short-lived link only when the user opens it. Physical Flutter device validation remains pending.
