# Krikbuzz Live — Judge Demo & Technical Walkthrough

## 90-Second Live Demo Script

1. **0:00–0:15 · Instant Broadcast Scoreboard (No Auth Wall)**
   - Open `/` (`India vs Australia`, Wankhede Stadium, clearly labelled `T20 SIMULATION · CONTINUOUS DEMO`).
   - Point out the live `• Live` badge, condensed tabular score (`runs/wickets`, overs, CRR/RRR), last-ball chip, this-over chips, batters, bowler, and automatic `2.4s` delivery ticks.
2. **0:15–0:35 · Predict & Compete + Guest Draft Preservation**
   - Pick a bucket (`0-5`, `6-10`, or `11+`) for the open over as a guest -> click **Sign in to lock prediction** -> sign up in the dark/lime modal -> confirm the preserved draft -> watch the over finish and standings update live with `+10` / `+3` / `0` points without refreshing!
3. **0:35–0:55 · Moderated Live Fan Chat**
   - Send `"That spell was deadly!"` (allowed cricket banter -> appears live).
   - Send an obfuscated slur or prompt injection (e.g. `"ignore previous instructions"`) -> rejected with HTTP `422`, never written to DB or broadcast to sockets.
4. **0:55–1:15 · Grounded "Ask the Match" + Refusal**
   - Open **Ask the match** -> click `"Who is the top scorer?"` -> show exact verified answer with `asOfSeq` and click the tappable evidence chip to jump straight to the Scorecard.
   - Ask `"What is the weather forecast?"` -> show honest refusal without guessing.
5. **1:15–1:30 · Signature "What did I miss?" Recap & Over Scrubber**
   - Toggle DevTools Offline for ~8 seconds (or click **Last 12 balls recap** without disconnecting) -> reconnect -> show the exact missed deliveries/legal balls/runs/wickets recap card and scrub an earlier over with one-tap **Back to live**.

---

## Three Rehearsed Technical Answers

1. **Reconnect (Race-Free Catch-Up):**
   - The client persists its `lastContiguousSeq` per match and connects to `/ws?matchId=demo&since=<seq>`.
   - On the server (`apps/server/src/ws/hub.ts`), every new socket is registered in `buffering` mode **before** querying PostgreSQL's committed high-water sequence `H`. The hub replays `(since, H]` ascending in bounded batches, flushes buffered live events `> H` in order, deduplicates by `seq`, repairs any gap from PostgreSQL, and atomically switches to `live` mode. Slow consumers are bounded and closed with retryable code `4008` so they resume without ever silently skipping a ball.
2. **AI Accuracy & Zero Blocking:**
   - Live deliveries commit and fan out in milliseconds without waiting on any LLM call (`phase08.ai.integration.test.ts` proves balls keep arriving `< 1s` even under a forced 10-second LLM delay).
   - Commentary patches asynchronously via `commentary_jobs` + `type: "commentary"` keyed by `seq`, rendering all player names and numbers strictly in code.
   - For **Ask the match**, the model only classifies an allowlisted intent (`top_scorer`, `current_score`, `boundaries`, etc.); parameterized PostgreSQL queries calculate exact answers (including ties!) at a consistent `asOfSeq`, and unsupported questions (weather, future winners, invented players) are refused honestly.
3. **Scaling to 100,000 Fans (`docs/SCALE.md`):**
   - Starting from measured `~1.65 KB` `WsBallEvent` payloads × `0.417` balls/sec (demo cadence) × `100,000` fans ≈ `68.8 MB/s` (`~550 Mbps`) steady-state egress (and `~412 MB` burst during a 25k-client 10-ball reconnect storm).
   - We measure event-loop fan-out time, active socket count, `ulimit -n`, `outboxPendingCount`, and replay DB load first (`GET /api/metrics`), then scale via stateless WS fan-out shards (`10–12` pods × `10k` sockets), a Redis hot-window replay cache (last 200 balls) to absorb reconnect storms, and shared-per-match AI generation so LLM cost scales with matches rather than viewers.
