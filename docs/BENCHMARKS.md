# Krikbuzz Live — Recorded Realtime Benchmarks

All measurements below are **real observed runs** produced by repeatable scripts in this repository. Local loopback results are reported strictly as local measurements and are never presented as hosted/Internet benchmarks.

---

## Phase 04 · 50-Client Native WebSocket Fan-Out, Replay Race & Catch-Up

- **Command**: `npm run verify:50clients` ([scripts/verify-50-clients.ts](../scripts/verify-50-clients.ts))
- **Timestamp (UTC)**: `2026-12-27T14:51:43.975Z`
- **Scope**: Local loopback (`127.0.0.1`) against real PostgreSQL 16 (Docker `:5433`, isolated `krikbuzz_test`) and Redis 7 (Docker `:6379`). 50 concurrent native `ws` clients; ball `seq 13` forced mid-replay at high-water mark `H=12`; 10 clients intentionally disconnected across the Innings 1 -> Innings 2 boundary (`seq 14..19`) and reconnected via `/ws?matchId=demo&since=<lastContiguousSeq>` while live balls `seq 20..29` continued arriving.
- **Measurement definition**: `receivedAtMs - Date.parse(ball.serverTime)` where `serverTime` is recorded at PostgreSQL transaction start (so latency includes full DB ACID commit + fan-out across all 50 sockets). Same-host clock (zero network RTT / clock skew).
- **Environment**: `win32 10.0.26300 (x64)` · Node.js `v22.20.0` · 16 vCPUs · 15.6 GB RAM

| Metric                                               | Observed Result                                 | Requirement / Target |
| ---------------------------------------------------- | ----------------------------------------------- | -------------------- |
| Connected clients                                    | `50` (`10` disconnected & reconnected mid-test) | `50`                 |
| Replay race forced mid-DB-query                      | `true` (`seq 13` committed at `H=12`)           | Required             |
| Innings boundary crossed (`1 -> 2`)                  | `true`                                          | Required             |
| Expected balls per client (vs REST `/balls?since=0`) | `29`                                            | Exact match          |
| Total ball deliveries verified across all 50 clients | `1,450`                                         | `1,450`              |
| Live connected delivery latency samples              | `740`                                           | —                    |
| **p50 latency**                                      | **`152 ms`**                                    | `< 1000 ms`          |
| **p95 latency**                                      | **`390 ms`**                                    | `< 1000 ms`          |
| **p99 latency**                                      | **`399 ms`**                                    | `< 1000 ms`          |
| **Max latency (slowest client)**                     | **`400 ms`** (`client-47`)                      | **`< 1000 ms`**      |
| Missing balls                                        | **`0`**                                         | `0`                  |
| Duplicate balls                                      | **`0`**                                         | `0`                  |
| Out-of-order balls                                   | **`0`**                                         | `0`                  |
| Overall result                                       | **PASS**                                        | —                    |
