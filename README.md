# WinChat

WinChat is a real-time messaging app for direct conversations and small teams. It combines a Rust API, PostgreSQL storage, native WebSockets, and a React client in one deployable stack.

## Preview

![WinChat landing page](docs/screenshots/landing.png)

| Direct messages | Admin dashboard |
| --- | --- |
| ![WinChat direct messages](docs/screenshots/direct-message.png) | ![WinChat admin dashboard](docs/screenshots/admin-dashboard.png) |

## Features

- Direct and group messaging with replies, threads, edits, reactions, pins, mentions, attachments, delivery state, and read receipts.
- Realtime message, typing, presence, reaction, notification, and conversation updates over WebSocket, with cursor-based sync after reconnect.
- Group roles and permissions, invite links, archive, mute, and conversation settings.
- Message search with conversation, sender, date, type, and shared-link filters.
- Notification history, unread counts, DND schedules, and per-event preferences.
- Privacy controls for presence, last seen, read receipts, profile visibility, and direct-message permission.
- Admin tools for reports, announcements, account suspension, platform settings, server health, and audit logs.
- English and Indonesian interfaces, light and dark themes, and responsive layouts.
- Optional Redis fanout and presence for running more than one API instance.

## Stack

| Layer | Technology |
| --- | --- |
| Frontend | React 19, TypeScript, Vite 6, Tailwind CSS 4, TanStack Query 5, Zustand 5 |
| Backend | Rust, Axum 0.8, Tokio, SQLx 0.8, PostgreSQL 17 |
| Realtime | Native WebSocket, in-process fanout, or Redis Pub/Sub |
| Auth | Argon2id passwords, short-lived JWT access tokens, rotating refresh sessions |
| Uploads | Local disk or S3-compatible storage with authenticated downloads and MIME checks |
| Email | SMTP for verification, password reset, and account notices |

## Run With Docker

```bash
cp .env.example .env
docker compose up --build
```

Open `http://localhost:3000`.

The development stack starts PostgreSQL, Redis, MinIO, Mailpit, the API, and the Nginx frontend. Mailpit is available at `http://localhost:8025` for verification and password reset messages. MinIO runs at `http://localhost:9001`.

## Run on Windows

Requirements: Rust, Node.js 20 or newer, npm, and PostgreSQL 17.

```powershell
.\start-winchat.cmd
```

The launcher starts PostgreSQL when needed, starts the API and frontend, and opens `http://localhost:5173`. Stop it with `.\stop-winchat.cmd`. Runtime logs are written to `%TEMP%\winchat-local\logs`.

No account is seeded. Register through the UI, then promote the account once:

```sql
UPDATE users SET role = 'admin' WHERE username = 'your_username';
```

Sign out and back in after changing the role.

## Tests

From the repository root, with the API running:

```bash
node tests/api-e2e.js
node tests/api-security.js
```

Unit and browser tests:

```bash
cd backend && cargo test --locked
cd frontend && npm test
cd frontend && npm run test:e2e
```

Run the security suite last or restart the API first, because its rate-limit test exhausts the auth limiter for the current minute. CI runs the frontend checks, backend tests, API suites, and Playwright on every push and pull request.

## Configuration

The main backend variables are listed below. See [`.env.example`](.env.example) for the complete set.

| Variable | Default | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | `postgres://winchat:winchat@localhost:5432/winchat` | PostgreSQL connection string |
| `JWT_SECRET` | Development fallback | Access token signing key |
| `CORS_ORIGIN` | `http://localhost:5173` | Allowed browser origin |
| `PUBLIC_BASE_URL` | `http://localhost:8080` | Public API URL used in attachment links |
| `APP_URL` | `http://localhost:5173` | Frontend URL used in email links |
| `EXPOSE_DEV_TOKENS` | `true` | Return verification and reset tokens in API responses |
| `REDIS_URL` | unset | Optional Redis connection for shared events and presence |
| `S3_BUCKET` | unset | Optional S3 bucket. Local uploads are used when empty |
| `SMTP_URL` | unset | Optional SMTP relay. Links are logged locally when empty |
| `MAX_UPLOAD_BYTES` | `26214400` | Maximum upload size |

Set `EXPOSE_DEV_TOKENS=false`, a strong `JWT_SECRET`, and real SMTP and storage credentials before any public deployment.

## Deployment

`docker-compose.prod.yml` runs the application behind Nginx with TLS, database backups, Prometheus, and Grafana. It keeps PostgreSQL, Redis, MinIO, and the API off the public network.

```bash
cp .env.example .env
docker compose -f docker-compose.prod.yml up -d --build
```

You still need to provide a domain, TLS certificates, secrets, SMTP, and object storage. Certificate setup, backups, and monitoring are covered in the [deployment guide](docs/deployment.md).

Search uses PostgreSQL pattern matching and is intended for small to medium installations. Voice, video, bots, billing, and end-to-end encryption are outside the current scope.

## Project Layout

```text
backend/              Axum API, migrations, auth, messaging, WebSocket, storage, admin
frontend/             React client, realtime hooks, pages, UI components
tests/                Node API integration, security, and admin suites
infrastructure/k6/    HTTP and WebSocket load tests
deployment/           Nginx, backups, Prometheus, and Grafana configuration
docs/                 Architecture, API, WebSocket, schema, and performance references
```

## Documentation

- [Architecture](docs/architecture.md)
- [API specification](docs/api-specification.md)
- [WebSocket protocol](docs/websocket-protocol.md)
- [Database schema](docs/database-schema.md)
- [Performance and load testing](docs/performance.md)
- [Recorded benchmark results](docs/performance-results.md)
- [Deployment guide](docs/deployment.md)

## License

[MIT](LICENSE)
