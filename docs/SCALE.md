# Scaling Krikbuzz Live to 100,000 Concurrent Fans

> **Scope & Honesty Note:** This document is a first-principles engineering capacity analysis grounded in actual measured payload sizes and delivery cadence from our 50-client local and 2-instance benchmarks. **We have NOT executed a 100,000-client load test**; all 100k numbers below are explicit engineering estimates showing where the first bottlenecks appear and how we scale horizontally.

---

## 1. Measured Baseline Inputs

| Metric                                                          | Measured Value (Current Codebase)                   |
| --------------------------------------------------------------- | --------------------------------------------------- |
| Average `WsBallEvent` JSON frame size                           | ~1,650 bytes (~1.65 KB uncompressed)                |
| Continuous demo delivery rate                                   | 1 delivery / 2.4s (`0.417` deliveries/sec)          |
| Real T20 match delivery rate                                    | ~1 delivery / 30–40s (`0.03` deliveries/sec)        |
| Non-ball broadcast events (commentary patch, chat, leaderboard) | ~0.5–3 events/sec/match (depends on chat volume)    |
| Per-socket Node.js + `ws` + TCP buffer overhead                 | ~45–65 KB RAM per idle/active TLS-terminated socket |

---

## 2. Bandwidth & Egress Estimates (100,000 Fans on One Hot Match)

- **Demo cadence (`0.417` balls/sec × `1.65 KB` × `100,000` fans):**
  - Steady-state ball egress ≈ **`68.8 MB/s`** (~**`550 Mbps`**) uncompressed.
  - With `permessage-deflate` or pre-serialized compact delta snapshots (omitting repeated team metadata): ~`35–45%` reduction (~`220–300 Mbps`).
- **Real T20 cadence (`0.03` balls/sec):** ~`5 MB/s` (~`40 Mbps`) for ball frames; chat bursts dominate instead.
- **Reconnect storm (e.g., 25,000 mobile fans reconnecting simultaneously after a 10-ball tunnel drop):**
  - `25,000 × 10 × 1.65 KB` ≈ **`412 MB`** burst over 5–10 seconds (~`330–660 Mbps` spike) PLUS 25,000 concurrent replay reads if uncached.

---

## 3. First Bottlenecks & What We Measure First

Before optimizing blindly, we instrument and watch (exposed non-sensitively via `GET /api/metrics` and structured logs):

1. **Event-loop lag & fan-out duration (`p95`/`max` broadcast time per ball)**: single Node.js process hits CPU serialization limits around `8,000–15,000` active sockets if JSON is re-serialized per socket (we pre-serialize the JSON string once per broadcast in `WebSocketHub`).
2. **Linux file descriptors (`ulimit -n`) & ephemeral ports**: default `1024` FDs fail immediately; hub containers require `ulimit -n 65536+` and `net.core.somaxconn` tuning.
3. **Socket memory & slow-consumer backpressure**: `100,000 × 60 KB` ≈ `6 GB` RAM purely for sockets. Our `WebSocketHub` bounds every socket's send queue (`maxSendQueueSize`), replay buffer (`maxBufferEvents`), and `bufferedAmount`, closing stalled clients with retryable code `4008` so one slow 3G phone cannot OOM a hub.
4. **PostgreSQL replay read amplification during reconnect storms**: 25,000 simultaneous `SELECT ... FROM deliveries WHERE match_id = 'demo' AND seq > $1` queries would saturate a single Postgres primary.
5. **LLM / AI cost & latency**: Running an LLM call per fan would bankrupt or stall the service. Because our architecture generates **1 commentary patch per ball** (shared across all 100k fans) and caches/bounds `Ask` via quotas + deterministic code execution, AI cost scales with **matches & questions**, not concurrent viewers!

---

## 4. Concrete Horizontal Scaling Architecture for 100k Fans

1. **Edge / Regional WebSocket Fan-Out Shards (`10–12` stateless Node.js hub pods × `10,000` sockets each)**:
   - TLS termination at L7 load balancers (Envoy / Nginx / ALB) with WebSocket upgrade support and graceful connection draining on deploy.
   - Pre-serialize each `WsServerEvent` once per shard and write the shared `Buffer` to sockets.
2. **Shared Hot-Window Replay Cache in Redis (eliminating DB replay storms)**:
   - Store the last `200` serialized ball events per active match in a Redis Sorted Set (`ZADD match:demo:balls <seq> <json>`).
   - 99% of mobile reconnects (`since >= lastSeq - 200`) serve `(since, H]` straight from Redis memory in `< 2ms`; only deep historical catch-ups hit a PostgreSQL read replica.
3. **Redis Pub/Sub Sharding / NATS / Kafka Fan-Out Tier**:
   - Single Redis pub/sub channel easily feeds 12–20 hub shards; beyond ~50 shards or multi-region PoPs, introduce regional fan-out brokers (NATS JetStream or Redis Streams + regional relay hubs) while keeping PostgreSQL + transactional `event_outbox` as the single authoritative ledger.
4. **Chat & Prediction Write Path Isolation**:
   - Chat already uses atomic Redis sliding-window rate limits (`5 msgs / 10s`). At 100k viewers, batch chat broadcasts into `250ms` micro-batches or shard chat rooms (`demo:room-1..N`) so chat egress never starves ball delivery frames.
   - Predictions remain serialized per match in PostgreSQL; at 100k scale, decouple prediction inserts into a write-behind queue validated against a cached `openOver` epoch in Redis, while still settling atomically per over.
