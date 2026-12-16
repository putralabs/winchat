# WebSocket Protocol

## Connection

```text
ws://localhost:8080/api/v1/ws?token=<access_token>
```

Through the production frontend, use the same origin:

```text
ws://localhost:3000/api/v1/ws?token=<access_token>
```

The token is a valid access JWT bound to a live session. The server rejects missing, invalid, expired, revoked, or suspended sessions before upgrading. If the session is revoked while a socket is open, the server closes that socket.

Messages are JSON text frames. Binary frames are ignored.

## Envelope

Every server event uses one envelope:

```json
{
  "event": "message.new",
  "version": 1,
  "data": {}
}
```

Client events use the same shape and must include `version: 1`. Events with a missing or unsupported version return an `error` with code `unsupported_version`.

```json
{
  "event": "message.send",
  "version": 1,
  "data": {}
}
```

## Connection Lifecycle

1. Client opens the socket with a valid access token.
2. Server responds with `ready`.
3. Client sends `sync` with the highest cached sequence per loaded conversation; server responds with `sync.result`.
4. Server sends `presence.updated` when the first socket for a user connects.
5. Client sends `ping` periodically. Server replies with `pong` and expects activity within 75 seconds; the server also sends `ping` every 25 seconds.
6. On disconnect, the server decrements the user's connection count and sends `presence.updated` with `offline` only when the last socket closes.
7. The client reconnects with exponential backoff and refreshes the access token when needed.

`ready`:

```json
{
  "event": "ready",
  "version": 1,
  "data": {
    "user_id": "uuid",
    "online_user_ids": ["uuid"],
    "presence_states": [
      { "user_id": "uuid", "presence": "online" },
      { "user_id": "uuid-2", "presence": "away" }
    ],
    "server_time": "2026-01-01T00:00:00Z"
  }
}
```

`online_user_ids` reflects connected users who allow online visibility at connection time. `presence_states` is an array of `{ user_id, presence }` entries for those users. Users with online visibility disabled are omitted, and `last_seen_at` is omitted when last-seen visibility is disabled. Later changes arrive through `presence.updated`.

## Client Events

### ping

```json
{ "event": "ping", "version": 1, "data": {} }
```

Response:

```json
{ "event": "pong", "version": 1, "data": { "time": "2026-01-01T00:00:00Z" } }
```

### message.send

Sends a message through the socket and returns an acknowledgement to the sender. The normal `message.new` event is still broadcast to conversation members.

```json
{
  "event": "message.send",
  "version": 1,
  "data": {
    "conversation_id": "uuid",
    "content": "Hello team",
    "message_type": "text",
    "reply_to_message_id": null,
    "thread_root_id": null,
    "attachment_ids": [],
    "mentions": [],
    "client_id": "optimistic-123"
  }
}
```

Acknowledgement:

```json
{
  "event": "message.ack",
  "version": 1,
  "data": {
    "client_id": "optimistic-123",
    "message": { "id": "uuid", "sequence_number": 42 }
  }
}
```

The `message` object is a full `MessageDto`. Failure returns `message_rejected`.

`client_id` is optional but recommended so the client can replace its optimistic row without duplicating it when `message.new` also arrives.

### typing.start and typing.stop

```json
{
  "event": "typing.start",
  "version": 1,
  "data": { "conversation_id": "uuid" }
}
```

`typing.start` is throttled to one event per conversation per two seconds per sender. The server verifies membership before publishing. Clients should also stop typing locally after a short idle timeout.

### message.read

```json
{
  "event": "message.read",
  "version": 1,
  "data": { "conversation_id": "uuid", "sequence": 42 }
}
```

Updates `last_read_sequence` with a monotonic `GREATEST` write, persists delivery and read receipts when enabled, and publishes `message.read` to the conversation.

### message.edit

```json
{
  "event": "message.edit",
  "version": 1,
  "data": { "message_id": "uuid", "content": "Updated text" }
}
```

Only the sender can edit a message. The server validates membership, text length, and message state before publishing `message.updated`.

### message.delete

```json
{
  "event": "message.delete",
  "version": 1,
  "data": { "message_id": "uuid" }
}
```

The server applies the same sender and group-permission rules as the HTTP endpoint before publishing `message.deleted`.

### message.react

```json
{
  "event": "message.react",
  "version": 1,
  "data": { "message_id": "uuid", "emoji": "fire" }
}
```

Toggles the sender's reaction for that emoji. The server publishes `message.reaction.updated` to conversation members.

### conversation.join and conversation.leave

```json
{
  "event": "conversation.join",
  "version": 1,
  "data": { "conversation_id": "uuid" }
}
```

`conversation.join` verifies membership and adds the conversation to the socket delivery set. `conversation.leave` removes it from the local delivery set without changing group membership. The server also updates live delivery sets automatically when a user is added to, removed from, or leaves a conversation.

### presence.update

```json
{
  "event": "presence.update",
  "version": 1,
  "data": { "presence": "away", "custom_status": "Heads down" }
}
```

Both fields are optional. `presence` must be `online`, `away`, or `dnd`. Updates last seen time, then publishes `presence.updated`.

### sync

```json
{
  "event": "sync",
  "version": 1,
  "data": {
    "cursors": [
      { "conversation_id": "uuid", "last_sequence": 42 }
    ]
  }
}
```

Clients send this after `ready` with the highest cached sequence per loaded conversation. The server validates membership for each conversation, up to 50 cursors, and returns missed messages with sequence numbers above each cursor. The server also returns `truncated: true` when a conversation has more than 100 missed rows.

## Server Events

### sync.result

```json
{
  "event": "sync.result",
  "version": 1,
  "data": {
    "available": true,
    "conversations": [
      {
        "conversation_id": "uuid",
        "messages": [],
        "latest_sequence": 42,
        "truncated": false
      }
    ],
    "server_time": "2026-01-01T00:00:00Z"
  }
}
```

Each `messages` entry is a full `MessageDto` ordered by sequence. Clients merge by message id and sequence. When `truncated` is true, or when no events are available, the client refetches that conversation through `GET /conversations/{id}/messages` instead of treating the sync as complete.

### message.new

`data` is a full `MessageDto`. Delivered to sockets whose conversation membership set contains the message conversation.

### message.delivered

```json
{
  "event": "message.delivered",
  "version": 1,
  "data": {
    "message_id": "uuid",
    "conversation_id": "uuid",
    "delivered_at": "2026-01-01T00:00:00Z"
  }
}
```

Sent when a recipient socket is online at send time, when a recipient reconnects, or when a recipient marks a conversation read. Clients update the sender's delivery indicator and treat delivery as read only after `message.read`.

### message.updated

`data` is a full `MessageDto`. Sent after edits and pin changes.

### message.deleted

```json
{
  "event": "message.deleted",
  "version": 1,
  "data": {
    "message_id": "uuid",
    "conversation_id": "uuid",
    "sequence": 42
  }
}
```

### message.reaction.updated

```json
{
  "event": "message.reaction.updated",
  "version": 1,
  "data": {
    "message_id": "uuid",
    "conversation_id": "uuid",
    "reactions": [
      { "emoji": "fire", "count": 2, "users": ["uuid"], "reacted_by_me": false }
    ]
  }
}
```

`reacted_by_me` is relative to the socket's user because reactions are built per recipient when messages are loaded. Broadcast reaction data is built for the acting user, so clients should recompute local state from user ids where needed.

### message.read

```json
{
  "event": "message.read",
  "version": 1,
  "data": {
    "conversation_id": "uuid",
    "user_id": "uuid",
    "sequence": 42
  }
}
```

### typing.updated

```json
{
  "event": "typing.updated",
  "version": 1,
  "data": {
    "conversation_id": "uuid",
    "user_id": "uuid",
    "display_name": "Maya Chen",
    "typing": true
  }
}
```

`typing` is `false` for `typing.stop`.

### presence.updated

Connected:

```json
{
  "event": "presence.updated",
  "version": 1,
  "data": {
    "user_id": "uuid",
    "presence": "away",
    "custom_status": "Heads down",
    "last_seen_at": "2026-01-01T00:00:00Z"
  }
}
```

`presence` is `online`, `away`, or `dnd` while at least one socket is connected.

Offline:

```json
{
  "event": "presence.updated",
  "version": 1,
  "data": {
    "user_id": "uuid",
    "presence": "offline",
    "last_seen_at": "2026-01-01T00:00:00Z"
  }
}
```

Presence includes custom status when changed through `presence.update`.

### conversation.updated

```json
{
  "event": "conversation.updated",
  "version": 1,
  "data": {
    "conversation_id": "uuid",
    "action": "created"
  }
}
```

`action` values include `created`, `updated`, `members_added`, `member_left`, `member_removed`, `hidden`, and `unhidden`. Member events also include `user_ids` or `user_id`. Direct conversations use `hidden` when removed from one member's list and `unhidden` when reopened or restored by a new message. Clients should refetch the conversation or remove it from local state based on the action.

### notification.new

```json
{
  "event": "notification.new",
  "version": 1,
  "data": {
    "notification_id": "uuid",
    "user_id": "uuid",
    "conversation_id": "uuid"
  }
}
```

Delivered only to sockets owned by `data.user_id`. `conversation_id` is omitted for account-level notifications such as security notices and admin announcements. Clients should invalidate notification lists and unread counters when this event arrives.

### error

```json
{
  "event": "error",
  "version": 1,
  "data": {
    "code": "invalid_message",
    "message": "conversation_id is required for message.send"
  }
}
```

Error codes:

- `invalid_event`: frame is not valid JSON or misses required envelope fields.
- `invalid_message`: message payload is invalid.
- `message_rejected`: message failed authorization or validation.
- `unsupported_version`: client event did not declare supported protocol version `1`.
- `unsupported_event`: event name is not supported.

## Delivery Rules

- Events with a `conversation_id` are delivered only to sockets whose user is currently a member. The live delivery set is updated when the user is added to, removed from, or leaves a conversation.
- `notification.new` is delivered only to the socket owner identified by `data.user_id`, regardless of conversation membership.
- Other events without a `conversation_id`, currently presence events, are delivered to all connected sockets.
- Lagging subscribers skip missed events and continue. Clients should refetch on reconnect or when a gap is detected.
- Delivery rows are written when at least one recipient socket is online, when a recipient connects, or when a recipient marks a conversation read.
- Read receipt events are suppressed when the reader disables read receipts. Persisted read receipts are still written only when receipts are enabled.
- Group permission checks apply to sends, mentions, pins, deletes, edits, and invites before events are emitted.
- Revoking a session or suspending an account closes matching live sockets. Access tokens are checked against their session on every HTTP request and socket upgrade.

## Client Behavior

The frontend client in `frontend/src/lib/ws.ts`:

- Builds the URL from `VITE_WS_URL` or the current origin.
- Reconnects with capped exponential backoff.
- Sends `ping` on an interval and treats missing pong responses as a stale connection.
- Refreshes the access token when reconnecting after an auth failure.
- Exposes typed subscription helpers used by `useRealtime`.
