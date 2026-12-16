# Architecture

## System Context

```text
Browser
  |
  | HTTP and WebSocket
  v
Nginx frontend container
  |-- static SPA assets
  |-- /api/      -> Axum API
  |-- /api/v1/ws -> Axum WebSocket
                      |
                      |-- PostgreSQL
                      |-- upload volume
```

The browser talks to one origin. Nginx serves the built React application and proxies API and WebSocket traffic to the API container. The API owns all authorization, persistence, upload handling, and realtime fan-out.

For local development, Vite serves the SPA and proxies `/api` and `/api/v1/ws` to the API, giving the same origin behavior without Nginx.

## Backend

The API is a single Axum service composed of these modules:

| Module | Responsibility |
| --- | --- |
| `lib` | Exposes backend modules to the binary and benchmark targets |
| `main` | Configuration loading, database pool, migrations, router, middleware, security headers |
| `config` | Environment parsing and defaults |
| `state` | Shared application state, event broadcast channel, presence registry, auth rate limiter |
| `error` | Typed errors and consistent JSON error responses |
| `auth` | Registration, login, refresh rotation, logout, verification, reset, bearer middleware |
| `users` | Profile, public profiles, blocks, sessions |
| `conversations` | Direct and group creation, listing, membership, preferences, deletion |
| `messages` | Message persistence, sequencing, replies, threads, edits, deletes, pins, reactions, reads, media |
| `attachments` | Multipart upload, validation, download authorization, deletion |
| `notifications` | Paginated history, unread counts, read state |
| `search` | Message and user search with membership scoping |
| `admin` | Aggregate statistics, server health, user moderation, announcements, audit logs |
| `reports` | Member abuse reports, admin review queue, resolution notes |
| `platform` | Registration switch, support email, admin-managed platform settings |
| `websocket` | Socket authentication, client events, subscriptions, presence, heartbeat timeout, session revocation |
| `permissions` | Membership, role, block, and group permission checks |
| `privacy` | Visibility, read receipt, notification, and DND policy helpers |

### Startup Sequence

1. Load `.env` if present and parse environment values.
2. Create the upload directory.
3. Open a PostgreSQL pool with 20 connections.
4. Run embedded SQLx migrations.
5. Build the router and bind the configured address.
6. Serve HTTP and WebSocket traffic with CORS, tracing, body limits, and security headers.

### Request Lifecycle

1. Axum matches the route.
2. Public routes run directly. Protected routes pass through `auth::require_auth`.
3. The middleware decodes the bearer JWT, checks the token type and expiry, then loads the current user row.
4. Suspended, deleted, or missing users are rejected with `403` or `401`.
5. The handler opens a transaction when multiple writes must commit together.
6. Domain events are published to the in-process broadcast channel after successful writes.
7. Errors become `{"error":{"code":"...","message":"..."}}` with an appropriate status.

### Authentication

- Passwords are hashed with Argon2id.
- Access tokens are JWTs signed with HS256 and contain the user id, session id, role, and token type.
- Refresh tokens are random opaque values. Only their hashes are stored in `user_sessions`.
- Refresh rotates the token: the old session row is revoked and a new session is issued.
- Logout revokes one refresh session. Logout all revokes every active session for the user.
- Verification and reset tokens are random and stored only as hashes.
- Session metadata records device name, user agent, IP address, expiry, and last use.

### Realtime

Each process owns a Tokio broadcast channel and an in-memory presence registry.

- A WebSocket connection authenticates with an access token in the query string.
- The connection loads the user's conversation ids once and uses that set to filter events.
- Messages created over HTTP or WebSocket call the same internal send function, so both paths emit identical events.
- Presence counts multiple sockets per user and emits online or offline only on transitions.
- Heartbeats mark stale sockets inactive after 75 seconds of silence; the server pings every 25 seconds.
- Delivery acknowledgements are stored when a recipient is online, reconnects, or marks a conversation read.
- Presence and last-seen values are filtered through user privacy settings.
- Typing events are throttled per sender and conversation.
- Sends, mentions, pins, deletes, edits, and invites are checked against stored group permissions.

See [WebSocket protocol](websocket-protocol.md) for event shapes.

### Storage

- PostgreSQL is the source of truth for users, conversations, messages, reactions, attachments, notifications, and audit logs.
- Message sequence numbers are unique per conversation and provide stable ordering and read markers.
- Uploads are written to `UPLOAD_DIR` and referenced by a unique storage key.
- File downloads always pass through the API so membership checks apply.
- Uploads are validated by declared MIME type, magic-byte signature, size, and sanitized file name.
- Downloads are authorized against conversation membership or uploader ownership.

## Frontend

The React application uses route-level pages, reusable components, TanStack Query for server state, and Zustand for client state.

| Area | Responsibility |
| --- | --- |
| `lib/api.ts` | Fetch wrapper, bearer header, token refresh, typed endpoints, uploads, blob fetching |
| `lib/ws.ts` | Reconnecting WebSocket singleton with event subscriptions and heartbeats |
| `hooks/data.ts` | Queries and mutations for conversations, messages, users, notifications, admin |
| `hooks/useRealtime.ts` | Applies WebSocket events to query caches and client stores |
| `stores/` | Auth session, UI preferences, composer and reply state, realtime presence and typing |
| `components/` | App shell, chat surface, composer, dialogs, UI primitives |
| `pages/` | Landing, auth, messages, settings, profile, notifications, admin, not found |

### Rendering and State

- TanStack Query caches conversations and paginated messages.
- Optimistic message sends render immediately with a client id and reconcile from `message.ack` or the event stream.
- WebSocket events update caches directly, avoiding full-page refetches for common actions.
- Auth state is persisted so a reload can resume a session and refresh the access token.
- Theme and density preferences are applied at the root and stored in the user profile where supported.
- Protected media is fetched as authenticated blobs and released with object URLs.

### Design System

- Tailwind CSS 4 provides tokens through CSS variables in `frontend/src/index.css`.
- The approved warm editorial palette uses light canvas `#f2eee5`, surface `#fbf8f1`, ink `#1a1713`, and primary `#d93a22`; the dark theme uses canvas `#15130f`, surface `#211d17`, ink `#f4eee2`, and primary `#ff5a3c`.
- Typography pairs Fraunces for display headings with IBM Plex Sans for interface text and IBM Plex Mono for metadata.
- Layouts collapse to a single column on small screens with a mobile conversation switcher.
- Motion is limited to purposeful transitions: message entry, dialogs, hover states, and typing indicators.

## Data Consistency

- Conversation creation, direct conversation reuse, and member insertion run in transactions.
- Message send validates membership and blocks, computes the next sequence number, inserts the row, attaches uploads, updates the conversation timestamp, creates notifications, and records audit data.
- Attachment rows are owned by the uploader until attached to a message. Authorization checks apply at download time.
- Deletes are soft deletes for messages so threads and replies retain a tombstone.
- Direct conversations are deduplicated by a canonical `direct_key` derived from sorted user ids.

## Scaling Path

The application supports shared state through optional Redis and S3-compatible storage. To scale further:

1. Set `REDIS_URL` to share realtime events and presence across API instances.
2. Put the API behind a load balancer that supports WebSocket upgrades.
3. Set `S3_BUCKET` and S3 credentials to move attachments off local disk.
4. Add a rate-limiting layer at the edge and per-user limits for send and upload.
5. Add read replicas for search and history if read volume grows.
6. Use a job queue for email, notifications, and media processing.
7. Add OpenTelemetry traces and structured metrics.

## Deployment Choices

- Local disk and in-process events are the default so a single instance runs without extra services.
- Redis enables cross-instance event fanout and TTL-based presence.
- S3-compatible storage keeps attachments available across instances. Downloads remain authenticated through the API.
- SMTP delivery sends verification and password-reset email. When SMTP is unset, links are logged for development.
- Search uses `ILIKE` for predictable results and simple setup. The schema also includes a full-text GIN index for a future ranking path.
- Read state uses `conversation_members.last_read_sequence`; per-message read rows are recorded only when read receipts are enabled.
- Privacy, DND, and group permission policies are enforced by the API, not only stored for the client.

## Testing

- Backend unit tests live beside the relevant modules in `backend/src/` and run with `cargo test`.
- Criterion microbenchmarks live in `backend/benches/core.rs` and exercise password hashing, validation helpers, and token utilities through the library target.
- Node suites in `tests/` exercise the running API, WebSocket flows, reconnect sync, reports, and security boundaries.
- Playwright tests in `frontend/playwright/` drive the real React client through two browser sessions for realtime messaging and reporting.
- k6 scripts in `infrastructure/k6/` cover HTTP and WebSocket load profiles.
