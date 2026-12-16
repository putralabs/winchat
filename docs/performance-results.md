# Local benchmark results

Run date: 2026-12-15

These results are a reproducible local baseline, not a production capacity claim. The k6 process, backend, and PostgreSQL all ran on the same laptop.

## Environment

| Item | Value |
| --- | --- |
| CPU | AMD Ryzen 5 5600H, 6 cores / 12 threads |
| RAM | 15.4 GB |
| OS | Windows 11 Home, build 26200 |
| Backend | `cargo build` debug binary |
| Database | PostgreSQL 17 on `127.0.0.1:55432` |
| Load generator | k6 v2.4.0 |
| Realtime topology | In-process WebSocket fanout, Redis disabled |
| Storage | Local disk, S3 disabled |

The backend and database shared the host with the load generator. Use a separate load-generator machine and a release build before treating these numbers as capacity results.

## HTTP common operations

Command:

```bash
k6 run \
  -e BASE_URL=http://127.0.0.1:8080 \
  -e RATE=50 \
  -e DURATION=20s \
  infrastructure/k6/http-load.js
```

The scenario cycles through conversation list, message history, notifications, profile, and message search.

| Metric | Target | Result |
| --- | --- | --- |
| HTTP request failure rate | below 1% | 0.00% |
| HTTP p95 latency | below 200 ms | 9.48 ms |
| Check success | above 99% | 100% |
| Throughput | - | 47.5 requests/s |

One request reached 641 ms; p90 was 8.72 ms and p95 was 9.48 ms.

## WebSocket connection tiers

Commands used the default ten load groups and low send rate:

```bash
k6 run \
  -e BASE_URL=http://127.0.0.1:8080 \
  -e TARGET_VUS=1000 \
  -e RAMP=5s \
  -e HOLD=10s \
  -e SESSION_MS=22000 \
  -e MESSAGE_INTERVAL_MS=2000 \
  -e SEND_PROBABILITY=0.01 \
  infrastructure/k6/websocket-load.js
```

| Tier | Sessions | Session success | Connect p95 | Delivery p95 | Messages sent | Messages received |
| --- | --- | --- | --- | --- | --- | --- |
| 100 | 145 | 99.31% | 7 ms | 32 ms | 40 | 637 |
| 500 | 600 | 100% | 8 ms | 43 ms | 138 | 6,366 |
| 1,000 | 1,572 | 100% | 13 ms | 66.09 ms | 169 | 13,925 |
| 5,000 experiment | 15,727 attempts | 36.07% | 2.81 s | 1.44 s | 288 | 87,071 |

The 100, 500, and 1,000 tiers met the targets for WebSocket connection establishment below one second and message delivery p95 below 300 ms.

## 5,000 connection experiment

The 5,000 connection tier did not meet the thresholds on this workstation. The same host opened 5,673 sockets successfully, but repeated reconnect attempts drove the iteration count to 15,727 and the connection success rate down to 36.07%.

This is treated as a load-generator and host limit, not a backend failure. The backend error log showed no application errors during the run, and the 1,000 connection tier on the same machine was clean. A valid 5,000 connection result needs:

- A separate Linux load-generator host.
- A release backend build.
- Raised file descriptor and ephemeral port limits on the load generator.
- PostgreSQL and Redis on separate hosts for a production-shaped topology.

## Reproduce

The exact scripts and tuning variables are documented in [Performance and load benchmark](performance.md). Export each run with `--summary-export` and record the host specification with the result.
