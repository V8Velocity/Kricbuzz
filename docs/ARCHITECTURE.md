# Krikbuzz Live — Architecture (Phase 01 Foundation)

## Compatibility & Stack Decisions

The repository started empty (containing only `Krikbuzz-Live-Prompts.md`), so we initialized the default competition stack with zero legacy baggage:

| Layer            | Choice                                                          | Rationale                                                                                              |
| ---------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Monorepo         | npm Workspaces (`packages/shared`, `apps/server`, `apps/web`)   | Native to Node 22 / npm 11; zero extra global package manager setup                                    |
| Shared Contracts | TypeScript + Zod (`@krikbuzz/shared`)                           | Single runtime validation & type source for HTTP payloads, errors, cricket calculations, and WS frames |
| Hub Service      | Express 5 + native `ws` (`apps/server/src/index.ts`)            | Long-running Node process serving REST `/api/*` and native WS `/ws` on one HTTP server & origin        |
| Simulator Worker | Standalone Node process (`apps/server/src/worker/simulator.ts`) | Independently runnable from HTTP visitors; shares Drizzle schema and Redis handles                     |
| Persistence      | PostgreSQL 16 + Drizzle ORM + SQL migrations                    | Strict ACID transactions, composite unique constraints, ordered replay & descending chat indexes       |
| Cache / Fan-out  | Redis 7 (`ioredis`)                                             | Ready for sliding-window chat rate limits (Phase 07) and multi-instance pub/sub fan-out (Phase 10)     |
| Web Client       | React 19 + Vite 7 + TypeScript + Tailwind CSS 3                 | Fast HMR, same-origin dev proxy for `/api` and `/ws`, dark sports broadcast theme tokens               |
| Testing & CI     | Vitest + Supertest + Playwright config + GitHub Actions         | Isolated `TEST_DATABASE_URL` test runs; empty-DB migration & double-seed verification in CI            |

---

## System Topology (Single-Origin Routing)

```mermaid
flowchart LR
    Browser["Mobile / Desktop Browser"]
    subgraph DevOrigin["Development Single Origin (Vite :5173)"]
      Vite["Vite Dev Server\n/api -> HTTP proxy\n/ws -> WS upgrade proxy"]
    end
    subgraph Hub["Long-Running Node Hub (:4000)"]
      Express["Express HTTP API\n/api/health, /api/matches"]
      WSHub["Native ws Hub\n/ws?matchId&since"]
    end
    Sim["Independent Simulator Worker\n(apps/server/src/worker/simulator.ts)"]
    PG[("PostgreSQL 16\nkrikbuzz / krikbuzz_test")]
    Redis[("Redis 7\nPub/Sub & Rate Limits")]

    Browser -->|"HTTP & WS (same origin)"| Vite
    Vite -->|"/api/* & /ws"| Express
    Vite -->|"/ws upgrade"| WSHub
    Express --> PG
    Express --> Redis
    WSHub --> PG
    Sim --> PG
    Sim --> Redis
```

In production builds (`NODE_ENV=production`), `apps/server` can also serve `apps/web/dist` directly on the same origin (or sit behind a single reverse proxy such as Nginx/Caddy routing `/` + `/api` + `/ws` on one host).

---

## Durable PostgreSQL Schema (11 Tables)

All schema changes are versioned as SQL migrations in `apps/server/drizzle/` and applied programmatically via `npm run db:migrate`:

1. **`users`** — Normalized lowercase unique email (`users_email_lower_uidx`), `password_hash`, `role` (`fan` | `admin`).
2. **`sessions`** — Opaque high-entropy token hashes (`sessions_token_hash_uidx`), expiry, revocation timestamp.
3. **`matches`** — Primary key `id` (e.g., `demo`), `venue` & 11-player `teams` JSONB, `current_edition`, `current_innings`, transactional `last_seq` + `snapshot` JSONB, `next_due_at`, `simulator_seed`.
4. **`match_editions`** — Internal monotonic loop counter `(match_id, edition)` tracking every simulated match while `matches.last_seq` keeps rising monotonically.
5. **`innings`** — Per-edition 1-based innings `(match_id, edition, innings_number)` storing aggregate totals, extras breakdown, crease state, free-hit flag, and structured scorecard JSONB.
6. **`deliveries`** — Immutable append-only ball log with unique constraint **`(match_id, seq)`** (`deliveries_match_seq_uidx`) serving both uniqueness and ordered replay (`WHERE match_id = $1 AND seq > $2 ORDER BY seq ASC`), plus `(match_id, edition, innings, over, seq)` for over settlement.
7. **`predictions`** — Fan over predictions with unique constraint **`(user_id, match_id, edition, innings, over)`** (`predictions_user_match_edition_innings_over_uidx`), settlement status, and leaderboard indexes.
8. **`chat_messages`** — Match-scoped moderated messages indexed by **`(match_id, created_at DESC, id DESC)`** (`chat_messages_recent_idx`) for cursor-paginated recent history.
9. **`commentary_jobs`** — Durable async queue keyed uniquely by `(match_id, seq)` with bounded retry state so AI commentary never blocks live scoring.
10. **`highlights`** — Grounded 3-item innings summaries keyed by `(match_id, edition, innings, language)`.
11. **`event_outbox`** — Transactional outbox (`dedupe_key` unique, unpublished index) guaranteeing at-least-once post-commit Redis fan-out and hub reconciliation.

---

## Test Database Isolation

- Development uses `DATABASE_URL` (`krikbuzz`).
- Automated tests exclusively use `TEST_DATABASE_URL` (`krikbuzz_test`), created automatically by `docker/postgres/init-dbs.sql` and ensured on demand by `apps/server/src/db/migrate.ts`.
- `assertIsTestDatabase()` enforces that destructive reset/truncate helpers reject any database whose name does not contain `test`.
