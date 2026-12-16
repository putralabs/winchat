# Performance and load benchmark

The benchmark in `infrastructure/k6/websocket-load.js` exercises connection setup, message delivery, and presence. `infrastructure/k6/http-load.js` covers common HTTP API operations:

- HTTP login and conversation setup.
- WebSocket connection establishment.
- Concurrent connections at 100, 500, 1,000, and 5,000 users.
- Message send acknowledgements.
- Delivery latency for acknowledged messages.
- Ping/pong keepalive behaviour.
- Common HTTP reads at a fixed arrival rate.

The benchmark scripts are intentionally outside the normal CI test job. Run it against a dedicated environment, not against production.

## Target thresholds

The script fails its k6 thresholds when any of these are missed:

| Signal | Target |
| --- | --- |
| HTTP request failure rate | below 1% |
| WebSocket connection success | above 99% |
| WebSocket connect time p95 | below 1,000 ms |
| Message delivery latency p95 | below 300 ms |
| General check success | above 99% |

The HTTP target is p95 below 200 ms for ordinary operations. The `http-load.js` scenario checks that target across conversation list, message history, notifications, profile, and search.

## Run HTTP load

```bash
k6 run -e BASE_URL=http://127.0.0.1:8080 -e RATE=50 -e DURATION=30s infrastructure/k6/http-load.js
```

The HTTP script defaults to 50 requests per second for 30 seconds and fails when p95 exceeds 200 ms.

## Run a WebSocket tier

Start PostgreSQL and the backend first. The backend must have `EXPOSE_DEV_TOKENS=true` so the script can verify the generated accounts automatically. If dev tokens are disabled, set `SEND_PROBABILITY=0` or adjust `setup()` to use existing verified accounts.

```bash
k6 run -e BASE_URL=http://127.0.0.1:8080 -e TARGET_VUS=100 infrastructure/k6/websocket-load.js
k6 run -e BASE_URL=http://127.0.0.1:8080 -e TARGET_VUS=500 infrastructure/k6/websocket-load.js
k6 run -e BASE_URL=http://127.0.0.1:8080 -e TARGET_VUS=1000 infrastructure/k6/websocket-load.js
k6 run -e BASE_URL=http://127.0.0.1:8080 -e TARGET_VUS=5000 infrastructure/k6/websocket-load.js
```

For a remote environment, replace `BASE_URL` and optionally `WS_URL`. Use `WS_URL` only if the API and WebSocket hosts differ.

```bash
k6 run \
  -e BASE_URL=https://chat.example.com \
  -e WS_URL=wss://chat.example.com/api/v1/ws \
  -e TARGET_VUS=5000 \
  infrastructure/k6/websocket-load.js
```

## Tuning

The default message rate is deliberately light so the test measures connection capacity before fanout saturates the test machine. Setup creates ten accounts and one group per account. VUs are distributed across those groups, so each message fans out to roughly one tenth of the connections. For larger tiers or a harsher fanout profile, lower the send rate:

```bash
k6 run \
  -e TARGET_VUS=5000 \
  -e SEND_PROBABILITY=0.01 \
  -e MESSAGE_INTERVAL_MS=10000 \
  infrastructure/k6/websocket-load.js
```

Other environment variables:

| Variable | Default | Purpose |
| --- | --- | --- |
| `TARGET_VUS` | `1000` | Highest stage target. Values above 1000 include the 5,000 stage. |
| `RAMP` | `30s` | Ramp time between tiers and down to zero. |
| `HOLD` | `1m` | Hold time at each tier. |
| `SESSION_MS` | `90000` | How long each VU keeps its socket open. |
| `MESSAGE_INTERVAL_MS` | `5000` | Send interval. Set to `0` for connection-only tests. |
| `SEND_PROBABILITY` | `0.02` | Chance that a VU sends on the interval. |
| `PING_INTERVAL_MS` | `20000` | Application-level ping interval. |
| `LOAD_USERS` | `10` | Number of generated accounts and groups, capped at 20 to stay within the auth rate limit. |

## What to record

For each tier, record the k6 summary plus server-side resource usage:

- `vus` maximum, which is the active concurrent connection count.
- `messages_sent` per second.
- `message_delivery_latency` p50, p95, p99.
- Backend CPU and RSS memory.
- PostgreSQL CPU, connections, transactions per second, and slow queries.
- Error rate and reconnect behaviour.
- Any rate-limit responses from the auth limiter.

Keep the generated JSON summary so the benchmark evidence is repeatable:

```bash
k6 run \
  --summary-export=load-1000.json \
  -e TARGET_VUS=1000 \
  infrastructure/k6/websocket-load.js
```

## Interpretation notes

- Run each tier on an otherwise idle host and allow the machine to recover between tiers.
- The setup registers ten fresh accounts and one group per account per run. It makes 20 auth requests, below the 30-per-minute limiter, so leave a minute between repeated runs or restart the backend.
- The backend and PostgreSQL share the same host when run locally, so client, server, and database CPU compete. Record the machine specification with the result.
- A 5,000-connection run is an experiment. If the test host cannot open the sockets, reduce `TARGET_VUS` and document the limiting resource instead of treating it as an application failure.
- Fanout within each load group is intentional. Tune `SEND_PROBABILITY`, `MESSAGE_INTERVAL_MS`, and `LOAD_USERS` when measuring message throughput rather than connection capacity.

## Local results

See [Local benchmark results](performance-results.md) for the recorded 100, 500, and 1,000 connection runs, the HTTP run, and the unpassed 5,000 connection experiment.

## Security regression suite

The security checks live in `tests/api-security.js` and run in CI. They cover authentication bypass, unauthorized conversation access, IDOR, SQL injection, XSS payload storage, malicious uploads, token replay, rate limiting, unauthenticated WebSocket access, and privilege escalation.

```bash
API_URL=http://127.0.0.1:8080/api/v1 node tests/api-security.js
```

Set `SKIP_RATE_LIMIT=true` only when re-running the suite repeatedly within the same backend rate-limit window.
