# API Specification

Base path: `/api/v1`

All request and response bodies are JSON unless noted. Protected endpoints require:

```http
Authorization: Bearer <access_token>
```

## Conventions

- Timestamps are ISO 8601 UTC strings.
- Ids are UUIDs.
- `type` fields use lowercase values such as `direct`, `group`, `text`, `image`, `file`.
- Paginated message history uses sequence numbers. `before` is exclusive and `limit` is clamped by the endpoint.
- Validation failures use HTTP `422`. Missing authentication uses `401`. Permission failures use `403`.
- Errors use one envelope:

```json
{
  "error": {
    "code": "validation_failed",
    "message": "Enter a valid email address"
  }
}
```

Error codes: `bad_request`, `unauthorized`, `forbidden`, `not_found`, `conflict`, `validation_failed`, `rate_limited`, `internal_error`.

## Rate Limits

Auth endpoints are limited to 30 requests per minute per IP. Exceeding the limit returns `429` with code `rate_limited`.

## Public Endpoints

| Method | Path | Description |
| --- | --- | --- |
| GET | `/health` | Liveness and version response |
| GET | `/ws?token=<access_token>` | WebSocket upgrade. See [WebSocket protocol](websocket-protocol.md) |

Health response:

```json
{ "status": "ok", "service": "winchat", "version": "0.1.0" }
```

## Authentication

Rate limited. These routes do not require a bearer token.

| Method | Path | Body | Response |
| --- | --- | --- | --- |
| POST | `/auth/register` | `email`, `username`, `password`, optional `display_name` | `AuthResponse` with optional `dev_verification_token` |
| POST | `/auth/login` | `identifier` (email or username), `password`, optional `device_name` | `AuthResponse` |
| POST | `/auth/refresh` | `refresh_token`, optional `device_name` | Rotated `AuthResponse` |
| POST | `/auth/logout` | optional `refresh_token` | Message response |
| POST | `/auth/forgot-password` | `email` | Message response with optional `dev_token` |
| POST | `/auth/reset-password` | `token`, `new_password` | Message response |
| POST | `/auth/verify-email` | `token` | Message response |

`AuthResponse`:

```json
{
  "user": {
    "id": "uuid",
    "username": "alex",
    "display_name": "Alex Rivera",
    "avatar_url": null,
    "bio": "",
    "custom_status": "",
    "last_seen_at": "2026-01-01T00:00:00Z",
    "created_at": "2026-01-01T00:00:00Z",
    "email": "alex@example.com",
    "role": "user",
    "is_active": true,
    "email_verified": false,
    "privacy": {},
    "settings": {}
  },
  "access_token": "jwt",
  "refresh_token": "opaque-token",
  "expires_in": 1800,
  "dev_verification_token": "only-when-enabled"
}
```

Notes:

- Registration returns a session immediately. Email verification is optional for access in this MVP.
- Refresh tokens are single use. A successful refresh revokes the old session and returns a new pair.
- Password reset revokes all active sessions for the account.
- When `EXPOSE_DEV_TOKENS=false`, `dev_verification_token` and `dev_token` are omitted.

## Current User and Accounts

All protected.

| Method | Path | Description |
| --- | --- | --- |
| POST | `/auth/logout-all` | Revoke all refresh sessions for the current user |
| GET | `/users/me` | Current `MeUser` |
| PATCH | `/users/me` | Update profile, privacy, and settings |
| GET | `/users/{user_id}` | Public profile |
| GET | `/users/search?q=&limit=` | Search active users |
| GET | `/search/users?q=&limit=` | Alias for user search |
| POST | `/users/{user_id}/block` | Block a user |
| DELETE | `/users/{user_id}/block` | Unblock a user |
| GET | `/users/me/blocks` | List blocked users |
| GET | `/users/me/sessions` | List active and historical sessions |
| DELETE | `/users/me/sessions/{session_id}` | Revoke a session |

Profile update accepts any subset of:

```json
{
  "display_name": "Alex Rivera",
  "username": "alex",
  "bio": "Building calmer tools.",
  "avatar_url": "https://...",
  "custom_status": "Heads down",
  "privacy": {
    "online_visibility": true,
    "last_seen_visibility": true,
    "read_receipts": false,
    "profile_visibility": "everyone",
    "message_permission": "everyone"
  },
  "settings": {
    "font_size": "md",
    "chat_layout": "comfortable",
    "enter_to_send": true,
    "time_format": "24h",
    "notifications": {
      "sound": true,
      "dnd_start": "22:00",
      "dnd_end": "07:30",
      "dnd_offset_minutes": 420
    }
  }
}
```

Validation limits: username 3 to 24 lowercase letters, numbers, or underscore. Display name 60 characters. Bio 280. Custom status 80. Avatar URL 500.

`profile_visibility` accepts `everyone` or `contacts`. `message_permission` accepts `everyone` or `contacts`. DND windows support overnight ranges and are evaluated in the user's local offset. Blocking prevents new direct conversations and message sends between the two users. `PublicUser.last_seen_at` is `null` when the viewer cannot see it. Profiles with `profile_visibility=contacts` are visible only to users who share a group conversation with the profile owner; user search applies the same rule.

## Conversations

All protected and scoped to membership.

| Method | Path | Description |
| --- | --- | --- |
| GET | `/conversations` | List conversations with unread counts, last message preview, and direct peer |
| POST | `/conversations` | Create a direct or group conversation |
| GET | `/conversations/{id}` | Conversation detail with members |
| PATCH | `/conversations/{id}` | Update group metadata or permissions. Permission changes are owner only |
| DELETE | `/conversations/{id}` | Hide a direct conversation for the caller or leave a group. Direct history and the other member's copy are preserved |
| GET | `/conversations/{id}/members` | List members |
| POST | `/conversations/{id}/members` | Add members |
| DELETE | `/conversations/{id}/members/{user_id}` | Remove a member or leave |
| PATCH | `/conversations/{id}/members/{user_id}` | Change a member role. Owner only |
| GET | `/conversations/{id}/invites` | List invite links. Requires `invite_members` |
| POST | `/conversations/{id}/invites` | Create an invite link. Requires `invite_members` |
| DELETE | `/conversations/{id}/invites/{invite_id}` | Revoke an invite link. Requires `invite_members` |
| POST | `/invites/{code}` | Join a group through an invite code |
| PATCH | `/conversations/{id}/preferences` | Mute or archive for the current user |

Create direct:

```json
{ "type": "direct", "member_ids": ["user-uuid"] }
```

Create group:

```json
{
  "type": "group",
  "name": "Design crew",
  "description": "Weekly design sync",
  "member_ids": ["user-uuid-1", "user-uuid-2"]
}
```

Add members. Requires `invite_members`:

```json
{ "user_ids": ["user-uuid-1", "user-uuid-2"] }
```

Group permissions. Owner only:

```json
{
  "permissions": {
    "send_messages": "everyone",
    "invite_members": "admin",
    "edit_info": "admin",
    "pin_messages": "admin",
    "delete_messages": "admin",
    "mention_everyone": "admin"
  }
}
```

Each key accepts `everyone` or `admin`. Defaults are `send_messages=everyone` and `admin` for the rest. Owners always bypass restrictions.

Deleting a direct conversation returns `{ "hidden": true }` and only hides it from the caller's list. The other member keeps the conversation and history. A new message or creating the direct conversation again restores it. Leaving a group returns `{ "left": true }`.

Member role:

```json
{ "role": "admin" }
```

Create invite:

```json
{ "expires_in_hours": 168, "max_uses": 25 }
```

Both fields are optional. Expiry defaults to 168 hours and is clamped to 1 through 720. `max_uses` is clamped to 1 through 1000.

Preferences:

```json
{ "muted_until": "2026-01-02T00:00:00Z", "archived": true }
```

Send `muted_until: null` to unmute and `archived: false` to restore.

Conversation summary fields include `id`, `type`, `name`, `description`, `avatar_url`, `created_by`, `last_message_at`, `role`, `last_read_sequence`, `muted_until`, `archived_at`, `member_count`, `unread_count`, `last_message`, `permissions`, `capabilities`, and `other_user` for direct conversations. `capabilities` resolves `permissions` against the caller's role and includes `send_messages`, `invite_members`, `edit_info`, `pin_messages`, `delete_messages`, and `mention_everyone`.

## Messages

All protected and scoped to membership.

| Method | Path | Description |
| --- | --- | --- |
| GET | `/conversations/{id}/messages?before=&limit=` | History ordered oldest to newest. `before` is a sequence number |
| POST | `/conversations/{id}/messages` | Send a message |
| POST | `/conversations/{id}/read` | Mark conversation read through a sequence |
| GET | `/conversations/{id}/pinned` | Pinned messages |
| GET | `/conversations/{id}/media` | Attachment messages |
| GET | `/messages/{id}` | Single message |
| PATCH | `/messages/{id}` | Edit message content. Sender only |
| DELETE | `/messages/{id}` | Soft delete. Sender, or group `delete_messages` permission |
| POST | `/messages/{id}/reactions` | Toggle a reaction |
| DELETE | `/messages/{id}/reactions` | Remove the caller reaction for an emoji |
| GET | `/messages/{id}/thread` | Thread replies |
| POST | `/messages/{id}/pin` | Pin or unpin. Requires group `pin_messages` |
| POST | `/messages/{id}/forward` | Copy a message to one or more conversations |

Send body:

```json
{
  "content": "Hello team",
  "message_type": "text",
  "reply_to_message_id": "uuid-or-null",
  "thread_root_id": "uuid-or-null",
  "attachment_ids": ["upload-uuid"],
  "mentions": ["user-uuid"],
  "client_id": "optimistic-client-id"
}
```

At least one of `content` or `attachment_ids` must be present. Messages with attachments should use `message_type` `image`, `video`, `audio`, or `file`. Replies set `reply_to_message_id`. Thread replies set `thread_root_id` to the root message id. Group sends require the `send_messages` permission. Content containing `@everyone` requires `mention_everyone` and mentions every member.

Mark read body:

```json
{ "sequence": 42 }
```

Forward body:

```json
{ "conversation_ids": ["uuid-1", "uuid-2"] }
```

Up to 20 target conversations are accepted. Attachments are copied to new upload records and files.

Reaction body:

```json
{ "emoji": "fire" }
```

Calling the endpoint again with the same emoji removes the current user's reaction.

Pin body:

```json
{ "pinned": true }
```

Pin response:

```json
{ "pinned": true }
```

`MessageDto` fields include `id`, `conversation_id`, `sender_id`, `sequence_number`, `content`, `message_type`, `reply_to_message_id`, `thread_root_id`, `pinned_at`, `edited_at`, `deleted_at`, `delivered_at`, `created_at`, `sender`, `reply_preview`, `reactions`, and `attachments`. `delivered_at` is set when at least one recipient has received the message. Marking a conversation read also records delivery for messages through the read sequence.

Deleted messages retain a row with `deleted_at` set and empty content. Replies and threads can still reference them.

## Attachments

All protected.

| Method | Path | Description |
| --- | --- | --- |
| POST | `/attachments/upload` | Multipart upload with field `file` or `attachment` |
| GET | `/attachments/{id}` | Authenticated download with membership check |
| DELETE | `/attachments/{id}` | Delete an unattached upload by its owner |

Upload response:

```json
{
  "id": "uuid",
  "file_name": "photo.png",
  "mime_type": "image/png",
  "file_size": 48123,
  "kind": "image",
  "url": "http://localhost:3000/api/v1/attachments/uuid"
}
```

Limits and checks:

- Maximum size from `MAX_UPLOAD_BYTES`, 25 MB by default.
- Allowed types include common image, video, audio, PDF, text, and archive formats.
- Magic-byte signatures must match the declared MIME type.
- File names are sanitized. Storage keys are generated ids plus a safe extension.
- Downloads require the caller to be a member of the conversation containing the attachment. Avatars and unattached uploads are restricted to their uploader.

## Notifications

All protected.

| Method | Path | Description |
| --- | --- | --- |
| GET | `/notifications?limit=&unread=` | Notification page with `items` and `unread_count` |
| GET | `/notifications/unread-count` | Unread total |
| POST | `/notifications/{id}/read` | Mark one notification read |
| POST | `/notifications/read-all` | Mark all read |

Notification types include mentions, replies, reactions, new direct messages, group invites, new members, admin announcements, and security notices. Payloads carry conversation, actor, and preview data used by the client. DND windows and notification preferences suppress message notifications while conversation unread state still updates. New records are pushed over the WebSocket as `notification.new`.

## Search

All protected. Results are limited to data the caller can access.

| Method | Path | Query | Result |
| --- | --- | --- | --- |
| GET | `/search/messages` | optional `q`, `conversation_id`, `sender_id`, `from`, `to`, `before`, `message_type`, `has_link`, `limit` | `MessageDto[]` |
| GET | `/search/users` | `q`, optional `limit` | `PublicUser[]` |

Message search matches non-deleted content in conversations where the caller is a member. `from` and `to` accept ISO dates or timestamps. `before` is a sequence cursor. `message_type` filters exact types such as `text`, `image`, `document`, or `link`. `has_link=true` matches content containing a URL. A query may be omitted when at least one filter is supplied; with neither a query nor filters, the endpoint returns an empty array.

## Public configuration

| Method | Path | Result |
| --- | --- | --- |
| GET | `/config` | `{ support_email }` |

This endpoint is unauthenticated. The support email is shown in account settings when an administrator sets it.

## Abuse reports

Authenticated members can report a message in a conversation they belong to or another account.

| Method | Path | Body | Result |
| --- | --- | --- | --- |
| POST | `/reports` | `message_id` or `target_user_id`, `reason`, optional `details` | `{ id, status }` |

A message report resolves the target from the message sender and requires conversation membership. Self-reports are rejected. A member can keep one open or in-review report per message or account. Report creation is written to the audit log.

## Admin

All protected. Requires `role = "admin"` on the current user.

| Method | Path | Description |
| --- | --- | --- |
| GET | `/admin/stats` | Counters plus server health: database reachability, Redis status, uptime, and version |
| GET | `/admin/users?q=&limit=&offset=` | Paginated user list |
| PATCH | `/admin/users/{id}/active` | Suspend or restore an account |
| POST | `/admin/announcements` | Send a notification to every active account |
| GET | `/admin/audit-logs?limit=` | Recent audit events |
| GET | `/admin/reports?status=&limit=` | Abuse reports, open first |
| PATCH | `/admin/reports/{id}` | Update report status and resolution note |
| GET | `/admin/settings` | Platform settings |
| PATCH | `/admin/settings` | Update registration access and support email |

Suspend body:

```json
{ "is_active": false }
```

Announcement body:

```json
{ "message": "Maintenance starts at 22:00 UTC" }
```

The response includes `sent`, the number of active accounts notified.

Suspension takes effect on the next protected request and revokes active sessions. The backend publishes an internal event that closes matching live WebSocket connections.

Report update body:

```json
{ "status": "resolved", "resolution_note": "Action taken" }
```

Status is one of `open`, `reviewing`, `resolved`, or `dismissed`.

Settings update body, with either field optional:

```json
{ "registration_enabled": true, "support_email": "help@example.com" }
```

When registration is disabled, `POST /auth/register` returns `403` while existing accounts can still sign in.

## Status Codes

| Status | Meaning |
| --- | --- |
| 200 | Success |
| 400 | Malformed request or invalid token payload |
| 401 | Missing, invalid, expired, or revoked authentication |
| 403 | Authenticated but not allowed |
| 404 | Resource missing or not visible to the caller |
| 409 | Conflict such as duplicate email or username |
| 422 | Validation failure |
| 429 | Auth rate limit exceeded |
| 500 | Unexpected server error |
