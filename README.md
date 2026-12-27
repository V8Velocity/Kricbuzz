# Krikbuzz Live

**Mobile-first live cricket match centre resilient to unreliable networks** — built for the India AI Open.

Opens directly onto a continuous **India vs Australia** T20 simulation (`demo`) delivering balls every 2.4 seconds with monotonic sequence numbers across innings, restarts, and looping editions, race-free native WebSocket catch-up, match-locked one-over predictions, fail-closed AI chat moderation, grounded "Ask the match" Q&A, "What did I miss?" network-drop recaps, two-instance HA reliability, and installable PWA offline scorecard caching.

---

## Architecture

```mermaid
flowchart LR
  Web["React + Vite + Tailwind PWA\n(320–1440px, IndexedDB Offline, Voice Ask)"]
  Proxy["Single-Origin Proxy\n(Vite Dev / Nginx HA)"]
  Hub1["Node.js Hub 1\n(Express + Native ws)"]
  Hub2["Node.js Hub 2\n(Express + Native ws)"]
  Sim["Independent Simulator Worker\n(2.4s tick, FOR UPDATE lock)"]
  AI["Async Commentary & Ask\n(Gemini / Groq / Deterministic Fallback)"]
  PG[("PostgreSQL 16\nAuthoritative Ledger + Outbox")]
  Redis[("Redis 7\nPub/Sub + Sliding-Window Rate Limits")]

  Web <-->|HTTPS + WSS /ws| Proxy
  Proxy <--> Hub1
  Proxy <--> Hub2
  Hub1 <--> PG
  Hub2 <--> PG
  Hub1 <--> Redis
  Hub2 <--> Redis
  Sim -->|TX commit + outbox| PG
  Sim -->|Post-commit publish| Redis
  AI -->|Read facts / patch seq| PG
  AI -->|commentary patch| Redis
```

---

## Quick Start (Local Development)

```bash
# 1. Start PostgreSQL 16 (:5433) and Redis 7 (:6379)
docker compose up -d

# 2. Install dependencies & configure environment
npm install
cp .env.example .env

# 3. Migrate & seed the continuous India vs Australia demo (safe to run repeatedly)
npm run db:migrate
npm run db:seed

# 4. Run Hub + Simulator + Vite Web Client (single origin at http://localhost:5173)
npm run dev
```

### Two-Instance HA Deployment (Docker Compose + Nginx)

```bash
docker compose -f docker-compose.ha.yml up --build
# Open http://localhost:8080 (Nginx load-balancing hub-1 + hub-2 + simulator)
```

### Cloud Deployment (Render Blueprint)

This repository includes a production multi-stage [Dockerfile](./Dockerfile) and [render.yaml](./render.yaml) defining:

- `krikbuzz-live-hub` (Web Service serving both API/WS and built SPA on one origin, health check `/api/health`)
- `krikbuzz-live-simulator` (Background Worker running migrations, idempotent seed, and continuous 2.4s simulator)
- Managed PostgreSQL (`krikbuzz-postgres`) and Redis (`krikbuzz-redis`)

**Deploy in 3 steps:**

1. Push this repository to GitHub (`git remote add origin <your-repo-url> && git push -u origin main`).
2. In Render Dashboard -> **New +** -> **Blueprint**, select your GitHub repo.
3. Set `CORS_ORIGIN` to your live `https://<service>.onrender.com` URL (and optionally `LLM_PROVIDER=gemini` + `LLM_API_KEY` for live AI moderation/commentary/intent routing).

> **Live Deployment Status:** Pending user authorization/hosting credentials; run `BASE_URL=https://<your-live-url> npm run verify:blackbox` and `BASE_URL=https://<your-live-url> npm run load:test` immediately after deploy to verify the hosted instance.

---

## Verification & Test Commands

| Command                                                                            | What It Verifies                                                                          |
| ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `npm run build`                                                                    | Builds `@krikbuzz/shared`, `@krikbuzz/server`, and `@krikbuzz/web`                        |
| `npm run typecheck`                                                                | Strict TypeScript checks across all 3 workspaces                                          |
| `npm run lint`                                                                     | ESLint across all workspaces (0 errors, 0 warnings)                                       |
| `npm run test:unit`                                                                | Shared cricket scoring + web stream, draft, recap, analysis, offline store unit tests     |
| `npm run test:server`                                                              | Full Phase 01–10 server integration suite against isolated `krikbuzz_test` DB + Redis     |
| `npm run verify:blackbox`                                                          | Independent black-box check of every required evaluator endpoint (`BASE_URL` supported)   |
| `npm run load:test`                                                                | 50-client native WebSocket load & reconnect test (`BASE_URL`, `DURATION_MS=60000`)        |
| `npm run verify:ui`                                                                | Headless Chromium layout, font, and screenshot audit across `320`, `390`, `768`, `1440px` |
| `npm run verify:proxy`                                                             | Single-origin Vite dev proxy HTTP + native `/ws` verification                             |
| `npm run admin:provision -- --email admin@example.com --name Admin --password ...` | Server-side admin provisioning CLI                                                        |

---

## Key Evaluator API Examples

```bash
curl http://localhost:4000/api/health
# {"status":"ok"}

curl http://localhost:4000/api/matches
curl "http://localhost:4000/api/matches/demo/balls?since=0"
curl http://localhost:4000/api/matches/demo/scorecard
curl http://localhost:4000/api/matches/demo/leaderboard

curl -X POST http://localhost:4000/api/matches/demo/ask \
  -H "Content-Type: application/json" \
  -d '{"question":"Who is the top scorer?"}'
```

---

## Documentation & Honest Limitations

- [docs/API.md](./docs/API.md) — Full HTTP & WebSocket contract
- [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) — System design & invariants
- [docs/SCALE.md](./docs/SCALE.md) — 100,000-fan engineering capacity plan (estimates only, not a claimed 100k test)
- [docs/EVIDENCE.md](./docs/EVIDENCE.md) — Requirement-by-requirement evaluator audit
- [docs/DEMO.md](./docs/DEMO.md) — 90-second demo script & rehearsed judge Q&A
- [docs/PROGRESS.md](./docs/PROGRESS.md) — Phase-by-phase build log and observed evidence
- **Honest limitations:** Live Gemini/Groq calls activate only when `LLM_PROVIDER` and `LLM_API_KEY` are set server-side (otherwise clearly labelled deterministic/local paths run without faking AI). Background Web Push requires HTTPS + `VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY`; foreground wicket alerts work everywhere.
