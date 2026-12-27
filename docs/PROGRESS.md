# Krikbuzz Live — Progress Log

## Phase 01 · Foundation and Contract — COMPLETE

**Completed**: 2026-12-27  
**Environment**: Windows (Node.js v22.20.0, npm 11.6.1, Docker Engine 29.6.2, PostgreSQL 16 Alpine on host `:5433`, Redis 7 Alpine on host `:6379`)

### Compatibility & Architecture Decisions

- The workspace began empty except for `Krikbuzz-Live-Prompts.md`, so we initialized an npm-workspace monorepo (`packages/shared`, `apps/server`, `apps/web`) matching the competition stack: React 19, Vite 7, TypeScript 5.8 (strict mode), Tailwind CSS 3, Express 5, native WebSockets via `ws`, PostgreSQL 16 with Drizzle ORM, Redis 7 via `ioredis`, Vitest, Supertest, and Playwright config.
- Host port `5432` was already occupied by a local Windows PostgreSQL 18 service (`postgresql-x64-18`), so Docker Compose defaults PostgreSQL to `${POSTGRES_PORT:-5433}:5432` (configurable via `.env`, while GitHub Actions CI uses `:5432` via explicit workflow env vars).
- All packages and root scripts use pure ESM (`"type": "module"`). `@krikbuzz/web` aligns `vite` to `^7.3.0` to share a single hoisted Vite instance with `vitest`.

### What Was Implemented

1. **Monorepo & Tooling**:
   - Root npm workspaces (`package.json`, `tsconfig.base.json`, `eslint.config.mjs`, `.prettierrc`, `.prettierignore`, `.gitignore`, `.env.example`, `docker-compose.yml`, `docker/postgres/init-dbs.sql`, `.github/workflows/ci.yml`, `README.md`).
2. **Shared Runtime Contracts (`packages/shared`)**:
   - Zod schemas and TypeScript types for REST responses, canonical `AppError` / `ApiErrorResponse` codes, cricket domain models (`Team`, `Player`, `Venue`, `MatchSnapshot`, `Delivery`, `NextPrediction`), native WebSocket discriminated events (`hello`, `ball`, `commentary`, `chat`, `leaderboard`, `summary`, `error`, `pong`), and pure cricket helpers (`formatCompletedOvers`, `getCurrentOneBasedOver`, `computeRunRate`, `computeRequiredRunRate`, `classifyRunsBucket`, `computeNextPrediction`).
3. **Durable PostgreSQL Schema, Migrations & Seed (`apps/server`)**:
   - Drizzle schema (`apps/server/src/db/schema.ts`) and generated SQL migration (`apps/server/drizzle/0000_sloppy_scarecrow.sql`) creating all 11 durable tables: `users`, `sessions`, `matches`, `match_editions`, `innings`, `deliveries`, `predictions`, `chat_messages`, `commentary_jobs`, `highlights`, and `event_outbox`.
   - Enforced uniqueness on `deliveries(match_id, seq)` (`deliveries_match_seq_uidx`) and `predictions(user_id, match_id, edition, innings, over)` (`predictions_user_match_edition_innings_over_uidx`), plus ordered replay and descending recent-chat (`chat_messages_recent_idx`) indexes.
   - Transactional `last_seq` + `snapshot` persistence on `matches`.
   - Idempotent seed (`apps/server/src/db/seed.ts`) creating the clearly labelled T20 simulation `demo` (`India vs Australia`, Wankhede Stadium, Mumbai, two complete 11-player XIs, edition 1, innings 1, `0/0 (0.0 ov)`, zero fake users/chat/predictions/viewer counts).
   - Isolated test DB helper (`apps/server/src/test/testDb.ts`) strictly guarding `TEST_DATABASE_URL` (`krikbuzz_test`).
4. **Long-Running Hub Service & Standalone Simulator Worker (`apps/server`)**:
   - Express hub (`apps/server/src/app.ts`, `apps/server/src/index.ts`) serving `GET /api/health` (`{"status":"ok"}`), `GET /api/health/ready`, `GET /api/matches`, and `GET /api/matches/:id` with server-computed `nextPrediction`.
   - Native `ws` WebSocket hub (`apps/server/src/ws/hub.ts`) attached to the same HTTP server on `/ws?matchId=<id>&since=<seq>` with Origin validation, query validation, `hello` handshake, `ping`/`pong`, and structured error close codes.
   - Independently runnable simulator worker (`apps/server/src/worker/simulator.ts`) connecting directly to PostgreSQL and Redis (foundation standby ready for Phase 03 scoring engine).
5. **Walking Skeleton Web Client (`apps/web`)**:
   - React + Vite + Tailwind dark broadcast skeleton (`apps/web/src/App.tsx`) consuming `/api/health`, `/api/matches`, and same-origin native `/ws?matchId=demo&since=0` through Vite's `/api` + `/ws` dev proxy (`apps/web/vite.config.ts`).
6. **Documentation**:
   - [docs/API.md](./API.md) — full HTTP & WebSocket contract, 1-based innings/over vs 0-based completed overs display, internal edition ID, and server-computed `nextPrediction`.
   - [docs/ARCHITECTURE.md](./ARCHITECTURE.md) — system topology, single-origin routing, schema overview, and test DB isolation.

### Observed Verification Evidence

| Check                                      | Command                                            | Observed Result                                                                                                                                                                     |
| ------------------------------------------ | -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Containers healthy                         | `docker compose up -d --wait`                      | `krikbuzz-postgres` (`:5433`) Healthy, `krikbuzz-redis` (`:6379`) Healthy                                                                                                           |
| Migration generation                       | `npm run db:generate`                              | Generated `apps/server/drizzle/0000_sloppy_scarecrow.sql` with all 11 tables, indexes, and FKs                                                                                      |
| Empty DB migration (`krikbuzz`)            | `npm run db:migrate`                               | `[db:migrate] Migrations applied successfully to database "krikbuzz".`                                                                                                              |
| Seed #1 (fresh DB)                         | `npm run db:seed`                                  | `createdMatch=true, createdEdition=true, createdInnings=true` for `demo`                                                                                                            |
| Seed #2 (idempotency)                      | `npm run db:seed`                                  | `createdMatch=false, createdEdition=false, createdInnings=false` for `demo`                                                                                                         |
| Format check                               | `npm run format:check`                             | `All matched files use Prettier code style!`                                                                                                                                        |
| ESLint                                     | `npm run lint`                                     | 0 errors, 0 warnings                                                                                                                                                                |
| Build all workspaces                       | `npm run build`                                    | `@krikbuzz/shared`, `@krikbuzz/server`, `@krikbuzz/web` built cleanly (`vite build` succeeded)                                                                                      |
| Strict TypeScript check                    | `npm run typecheck`                                | 0 errors across all 3 workspaces                                                                                                                                                    |
| Shared unit tests                          | `npm --workspace @krikbuzz/shared run test`        | `1 passed (1)`, `8 passed (8)`                                                                                                                                                      |
| Web unit tests                             | `npm --workspace @krikbuzz/web run test`           | `1 passed (1)`, `2 passed (2)`                                                                                                                                                      |
| Server integration tests (`krikbuzz_test`) | `npm run test:server`                              | `1 passed (1)`, `7 passed (7)` — empty-DB migration, DB unique constraints, double seed, `/api/health`, `/api/matches`, `/ws` handshake/errors/origin `403`, standalone worker tick |
| Vite single-origin HTTP + WS proxy         | `npm run verify:proxy`                             | Verified `/api/health`, `/api/matches`, and native `/ws?matchId=demo&since=0` (`hello` + `pong`) via Vite dev proxy (`http://127.0.0.1:5174 -> http://127.0.0.1:58909`)             |
| Compiled standalone worker                 | `node apps/server/dist/worker/simulator.js --once` | Connected to Postgres & Redis (`matchFound: true`, `demo`, `edition: 1`, `lastSeq: 0`, `redisReachable: true`)                                                                      |
| Compiled hub live smoke test               | `node apps/server/dist/index.js` + HTTP probe      | `HEALTH={"status":"ok"}`, `READY={"status":"ready","dependencies":{"postgres":"ok","redis":"ok"}}`, `MATCH=demo\|India vs Australia\|edition=1\|seq=0\|nextOver=1`                  |

### Local Setup Instructions

```bash
docker compose up -d --wait
cp .env.example .env
npm install
npm run build
npm run db:migrate
npm run db:seed
npm run dev
```

### Changed / Added Files

- Root: `.env.example`, `.gitignore`, `.prettierignore`, `.prettierrc`, `.github/workflows/ci.yml`, `README.md`, `docker-compose.yml`, `docker/postgres/init-dbs.sql`, `eslint.config.mjs`, `package.json`, `package-lock.json`, `tsconfig.base.json`, `scripts/verify-single-origin-proxy.ts`
- `packages/shared/`: `package.json`, `tsconfig.json`, `src/{index,errors,cricket,api,ws,cricket.test}.ts`
- `apps/server/`: `package.json`, `tsconfig.json`, `drizzle.config.ts`, `vitest.config.ts`, `drizzle/0000_sloppy_scarecrow.sql`, `drizzle/meta/{_journal.json,0000_snapshot.json}`, `src/{index,app,phase01.integration.test}.ts`, `src/config/env.ts`, `src/db/{client,demoFixture,migrate,schema,seed}.ts`, `src/http/{errorHandler,routes/health,routes/matches}.ts`, `src/lib/{logger,redis}.ts`, `src/services/matchService.ts`, `src/test/testDb.ts`, `src/worker/simulator.ts`, `src/ws/hub.ts`
- `apps/web/`: `package.json`, `tsconfig.json`, `vite.config.ts`, `vitest.config.ts`, `playwright.config.ts`, `tailwind.config.ts`, `postcss.config.js`, `index.html`, `src/{main,App}.tsx`, `src/index.css`, `src/lib/{api,api.test}.ts`
- `docs/`: `API.md`, `ARCHITECTURE.md`, `PROGRESS.md`

### Remaining Risks & Known Gaps (Deferred to Subsequent Phases)

1. **No live ball generation yet (Phase 03)**: The standalone simulator worker runs in `foundation_standby` mode and validates Postgres/Redis connectivity, but does not advance deliveries or loop `demo` yet.
2. **No auth or RBAC yet (Phase 02)**: Signup, login, Argon2id hashing, opaque Bearer sessions, and admin role guards are deferred to Phase 02.
3. **No WebSocket replay buffering yet (Phase 04)**: `/ws` currently validates parameters/origin and emits `hello`/`pong`/`error`; buffered `(since, H]` replay and live fan-out arrive in Phase 04.
4. **Playwright browser binaries not downloaded yet**: `@playwright/test` and `playwright.config.ts` are wired up, while real browser UI specs and browser binary downloads start in Phase 05.
5. **npm audit advisories on dev tooling**: `npm install` reported 9 advisories in transitive packages (e.g., dev tooling/drizzle-kit/eslint); should be audited before production release in Phase 12 without introducing breaking upgrades prematurely.
6. **Port 5433 Docker default**: Local Docker Compose binds PostgreSQL to host `5433` to avoid colliding with existing host PostgreSQL installations on `5432`; any external tool assuming `5432` should read `DATABASE_URL` from `.env`.

---

## Phase 02 · Authentication and Roles — COMPLETE

**Completed**: 2026-12-27  
**Environment**: Windows (Node.js v22.20.0, npm 11.6.1, Docker PostgreSQL 16 `:5433`, Redis 7 `:6379`)

### What Was Implemented

1. **Authentication & Session Security (`apps/server`)**:
   - Exact endpoints implemented in `apps/server/src/http/routes/auth.ts` and `apps/server/src/services/authService.ts`:
     - `POST /api/auth/signup` (`201` `{ token, user }`): normalized lowercase email uniqueness, Zod validation, OWASP Argon2id password hashing (`memoryCost=19456`, `timeCost=2`, `parallelism=1`), unconditional `role: "fan"` assignment (ignores any injected role), 256-bit high-entropy `base64url` opaque Bearer token stored strictly as SHA-256 `token_hash` with expiry (`SESSION_TTL_SECONDS`).
     - `POST /api/auth/login` (`200` `{ token, user }`): case/whitespace-insensitive email lookup, constant-work dummy Argon2id check on unknown email, identical generic `401 UNAUTHORIZED` (`"Invalid email or password."`) on wrong password or unknown email.
     - `POST /api/auth/logout` (`204`): revokes active session (`revoked_at = now()`) immediately.
     - `GET /api/auth/me` (`200` `{ user }`): returns sanitized `{ id, name, email, role }`.
   - `Cache-Control: no-store` on all `/api/auth/*` responses; logger redacts auth headers, passwords, and tokens; `8kb` JSON body limit on `/api/auth/*` and `32kb` on `/api/*` returning structured `413 PAYLOAD_TOO_LARGE`.
   - Atomic Redis sliding-window rate limiter with in-memory fallback (`apps/server/src/http/middleware/rateLimit.ts`) applied to auth routes and Ask quotas (`429 RATE_LIMITED` + `Retry-After`).
2. **Server-Side Admin Provisioning CLI**:
   - `apps/server/src/cli/provisionAdmin.ts` (`npm run admin:provision -- --email ... --name ... --password ...`): creates or promotes an admin user directly in PostgreSQL via CLI flags, `ADMIN_*` env vars, or interactive terminal prompt. Zero hard-coded credentials; never prints passwords or hashes.
3. **Server-Side RBAC Matrix (`apps/server/src/http/middleware/auth.ts`, `apps/server/src/http/routes/matches.ts`)**:
   - Public read routes (no auth wall): `GET /api/health`, `GET /api/matches`, `GET /api/matches/:id`, `GET /api/matches/:id/balls?since=<seq>`, `GET /api/matches/:id/leaderboard`, `GET /api/matches/:id/chat`.
   - Fan or Admin write routes (`requireAuth` + `requireRole('fan', 'admin')`, `401` anonymous): `POST /api/matches/:id/predictions`, `POST /api/matches/:id/chat`.
   - Admin-only route (`requireAuth` + `requireRole('admin')`, `401` anonymous, `403` fan, `202` admin): `POST /api/matches/:id/simulate`.
   - Public quota-protected route (`optionalAuth` + sliding-window quota): `POST /api/matches/:id/ask`.
4. **Accessible Auth Dialog & Guest Draft Preservation (`apps/web`)**:
   - Dark broadcast modal (`apps/web/src/components/AuthDialog.tsx`) in `#090D11` / `#13191F` / `#C5FF45` with `role="dialog"`, `aria-modal="true"`, `role="tablist"`, `Escape` close, explicit `<label>` bindings, and contextual draft notices.
   - Fans watch live match data immediately with zero login wall.
   - Guest prediction picks and chat drafts persist across login (`apps/web/src/lib/drafts.ts`, `apps/web/src/App.tsx`); after login the client re-fetches `GET /api/matches/:id`, evaluates `evaluatePredictionDraft(draft, latestMatch)`, asks for explicit confirmation if the exact over is still open, and refuses to silently move a prediction to a different over if it closed.

### Observed Verification Evidence

| Check                                        | Command                                                                                                     | Observed Result                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Format & Lint                                | `npm run format:check && npm run lint`                                                                      | Passed (0 errors, 0 warnings)                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Build & Typecheck                            | `npm run build && npm run typecheck`                                                                        | `@krikbuzz/shared`, `@krikbuzz/server`, `@krikbuzz/web` built & typechecked cleanly                                                                                                                                                                                                                                                                                                                                                                                                |
| Shared unit tests                            | `npm --workspace @krikbuzz/shared run test`                                                                 | `1 passed (1)`, `8 passed (8)`                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Web unit tests (draft preservation + WS URL) | `npm --workspace @krikbuzz/web run test`                                                                    | `2 passed (2)`, `6 passed (6)` (`drafts.test.ts` 4/4 + `api.test.ts` 2/2)                                                                                                                                                                                                                                                                                                                                                                                                          |
| Server integration tests (`krikbuzz_test`)   | `npm run test:server`                                                                                       | `2 passed (2)`, `17 passed (17)` (`phase02.auth.integration.test.ts` 10/10 + `phase01.integration.test.ts` 7/7): valid signup/login, Argon2id & SHA-256 token hash DB verification, duplicate email 409, generic wrong-password/unknown-email 401, expired & revoked tokens 401, role injection blocked, anonymous 401, fan 403 on simulate, admin CLI & admin 202 authorization, public Ask + 429 quota, auth rate limit + 413 payload limit, zero credential-hash or email leaks |
| Admin CLI smoke test (`--test` DB)           | `npm run admin:provision -- --email cli-smoke@example.com --name "CLI Smoke Admin" --password "..." --test` | `Admin created: ... role=admin` (no password or hash printed)                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Vite single-origin proxy regression check    | `npm run verify:proxy`                                                                                      | Verified `/api/health`, `/api/matches`, and native `/ws` via Vite dev proxy (`http://127.0.0.1:5174 -> http://127.0.0.1:55482`)                                                                                                                                                                                                                                                                                                                                                    |

### Changed / Added Files (Phase 02)

- Root: `package.json`, `package-lock.json`, `.env.example`, `README.md`
- `packages/shared/`: `src/errors.ts`, `src/api.ts`
- `apps/server/`: `package.json`, `src/app.ts`, `src/config/env.ts`, `src/http/errorHandler.ts`, `src/http/middleware/{auth,rateLimit}.ts`, `src/http/routes/{auth,matches}.ts`, `src/services/authService.ts`, `src/cli/provisionAdmin.ts`, `src/phase02.auth.integration.test.ts`
- `apps/web/`: `src/App.tsx`, `src/components/AuthDialog.tsx`, `src/lib/{api,drafts,drafts.test}.ts`
- `docs/`: `API.md`, `PROGRESS.md`

### Remaining Risks & Known Gaps (Deferred to Subsequent Phases)

1. **Simulate endpoint authorization only (Phase 03)**: `POST /api/matches/:id/simulate` enforces real admin RBAC and returns `202` honesty response; serialized delivery generation and scoring engine arrive in Phase 03.
2. **Prediction lock serialization & settlement (Phase 06)**: `POST /api/matches/:id/predictions` currently validates auth, edition, open `nextPrediction`, and DB uniqueness; row-level serialization with concurrent ball writes, over settlement, and WS leaderboard broadcasts arrive in Phase 06.
3. **Chat moderation & 5-in-10s rate limit (Phase 07)**: `POST /api/matches/:id/chat` currently enforces fan/admin auth and plain-text persistence without leaking emails; 5-messages-in-10s sliding window, AI moderation (`422`), and WS chat fan-out arrive in Phase 07.
4. **Grounded Ask intent router (Phase 08)**: `POST /api/matches/:id/ask` currently enforces public access + sliding-window quota and returns real persisted snapshot score facts; full allowlisted LLM intent routing and refusal boundaries arrive in Phase 08.
5. **Interactive CLI password masking**: `readline/promises` interactive fallback prompts for password in plaintext when `--password` and `ADMIN_PASSWORD` are omitted; passing `ADMIN_PASSWORD` via env var avoids terminal echo and shell history exposure.

---

## Phase 03 · Cricket Engine and Simulator — COMPLETE

**Completed**: 2026-12-27  
**Environment**: Windows (Node.js v22.20.0, npm 11.6.1, Docker PostgreSQL 16 `:5433`, Redis 7 `:6379`)

### What Was Implemented

1. **Pure Deterministic Cricket Scoring Reducer & Seeded Generator (`apps/server/src/engine/`)**:
   - `prng.ts`: SplitMix32 / Mulberry32 deterministic PRNG derived directly from `(simulatorSeed, seq)` so restarts resume deterministically with zero lost in-memory RNG state.
   - `cricketReducer.ts`: Immutable pure reducer (`applyDelivery`, `startSecondInningsState`, `startNextEditionState`, `reconstructEditionSnapshot`) modeling striker/non-striker, bowler rotation (no consecutive overs, 4-over T20 cap), runs off bat, extras (`wide`, `no_ball`, `bye`, `leg_bye`), legal balls, boundaries (`4`/`6`), maidens (excluding byes/leg-byes from bowler runs conceded), free hits (including wide carryover on free hit and dismissal legality guards), documented 5-dismissal subset (`bowled`, `caught`, `lbw`, `stumped` including off wide, `run_out` including on free hits without bowler wicket credit), odd-run + end-of-over strike changes, 10 wickets / 120 legal balls / early chase wins / ties, and edition rollover without resetting `seq`.
   - `deliveryGenerator.ts`: Phase-aware seeded T20 delivery generator (powerplay, middle, death, tail-ender adjustment, chase pressure, free-hit legality).
2. **Single-Transaction Serialized Delivery Writer & Phase 06 Hook (`apps/server/src/services/deliveryService.ts`)**:
   - `advanceMatchDelivery()` acquires a PostgreSQL row-level exclusive lock (`SELECT ... FROM matches WHERE id = $1 FOR UPDATE`) and enforces persisted `next_due_at` gating so concurrent worker replicas never double-advance the same tick.
   - In one atomic transaction: allocates `seq = last_seq + 1`, inserts immutable `deliveries` row, updates `innings` (hydrating only the active over via `(match_id, edition, innings, over, seq)` index — O(1), never scanning full history), handles innings breaks and continuous edition loops, updates `matches` (`last_seq`, `snapshot`, `next_due_at`, `current_edition`, `current_innings`), inserts idempotent `commentary_jobs` (structured facts only), writes `event_outbox` (`event_type='ball'`, `dedupe_key='ball:<matchId>:<seq>'`), and invokes transactional `onOverSettlement` / `onInningsCompleted` / `onMatchCompleted` hooks for Phase 06 and Phase 09.
3. **Always-Running Simulator Worker & Admin Simulate Path**:
   - `apps/server/src/worker/simulator.ts`: Independently runnable drift-compensated simulator loop targeting `2400ms` (`SIMULATOR_INTERVAL_MS`, `< 3000ms` contract) regardless of HTTP visitors; resumes from committed DB state after restart.
   - `POST /api/matches/:id/simulate` (`apps/server/src/http/routes/matches.ts`): Admin-only endpoint now calls the exact same locked `advanceMatchDelivery()` write path (supporting optional explicit `outcome` overrides and returning `200` with committed `delivery` + `snapshot`).
   - `GET /api/matches/:id/balls?since=<seq>` returns all persisted `seq > since` ascending across innings and editions; `GET /api/matches` / `GET /api/matches/:id` reads the transactional `matches.snapshot` directly without scanning ball history.

### Observed Verification Evidence

| Check                                             | Command                                            | Observed Result                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------------------------- | -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Format & Lint                                     | `npm run format:check && npm run lint`             | Passed (0 errors, 0 warnings)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Build & Typecheck                                 | `npm run build && npm run typecheck`               | `@krikbuzz/shared`, `@krikbuzz/server`, `@krikbuzz/web` built & typechecked cleanly                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Shared & Web unit tests                           | `npm run test:unit`                                | Shared `8/8` passed, Web `6/6` passed                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Server unit + integration tests (`krikbuzz_test`) | `npm run test:server`                              | `4 passed (4)`, `31 passed (31)`: `cricketReducer.test.ts` (8/8 hand-calculated dots/singles/boundaries/wide/no-ball/free-hit/bye/maiden/wickets/odd-run-over-end/10-wickets/chase-win/tie/20-over reconstruction), `phase03.engine.integration.test.ts` (6/6 atomic outbox+commentary_jobs+Phase 06 settlement hook, duplicate worker lock + `next_due_at`, mid-over restart continuity + reconstruction, **two complete 20-over simulated matches into Edition 3** with strictly monotonic `seq` + Edition 2 reconstruction, admin `/simulate` serialized path, actual wall-clock `2.4s` delivery interval verified `< 3.0s`), plus Phase 02 (`10/10`) and Phase 01 (`7/7`) regression suites |
| Single-origin Vite proxy regression               | `npm run verify:proxy`                             | Verified `/api/health`, `/api/matches`, and native `/ws` via Vite proxy (`http://127.0.0.1:5174 -> http://127.0.0.1:57320`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Compiled standalone worker smoke test             | `node apps/server/dist/worker/simulator.js --once` | Committed `seq: 1`, `edition: 1`, `innings: 1`, `over: 1`, `ballInOver: 1`, `outcome: "6"`, `score: "IND 6/0 (0.1)"`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |

### Changed / Added Files (Phase 03)

- `packages/shared/`: `src/api.ts`
- `apps/server/`: `src/engine/{prng,cricketReducer,deliveryGenerator,cricketReducer.test}.ts`, `src/services/deliveryService.ts`, `src/worker/simulator.ts`, `src/http/routes/matches.ts`, `src/phase01.integration.test.ts`, `src/phase02.auth.integration.test.ts`, `src/phase03.engine.integration.test.ts`
- `docs/`: `API.md`, `PROGRESS.md`

### Remaining Risks & Known Gaps (Deferred to Subsequent Phases)

1. **Outbox dispatch & live WebSocket fan-out (Phase 04 / Phase 10)**: Committed `ball` events are durably persisted to `event_outbox`, while real-time WebSocket replay-race buffering `(since, H]` and post-commit live broadcast land in Phase 04 (and multi-instance Redis outbox dispatch in Phase 10).
2. **Prediction settlement consumer (Phase 06)**: `deliveryService.ts` exposes and tests the transactional `onOverSettlement` hook; actual `predictions` settlement scoring and leaderboard broadcasts plug into that hook in Phase 06.
3. **Async AI commentary worker (Phase 08)**: `commentary_jobs` rows are durably enqueued per delivery with structured facts only; deterministic commentary renders immediately while async LLM commentary patching lands in Phase 08.
4. **Innings 1 break duration**: Currently `innings_break` and `completed` snapshots display for one simulator interval (`2.4s`) before the next tick bowls ball 1 of Innings 2 or Edition `N+1`, ensuring the `<= 3s` continuous-delivery evaluator invariant is never violated.

---

## Phase 04 · Realtime Delivery and Catch-Up — COMPLETE

**Completed**: 2026-12-27  
**Environment**: Windows (`win32 10.0.26300 x64`, Node.js v22.20.0, 16 CPUs, 15.6 GB RAM, Docker PostgreSQL 16 `:5433`, Redis 7 `:6379`)

### What Was Implemented

1. **Race-Free Native WebSocket Hub (`apps/server/src/ws/hub.ts`)**:
   - Registers every new `/ws?matchId=<id>&since=<seq>` socket in `buffering` mode **before** querying the committed high-water sequence `H` from PostgreSQL (`matches.last_seq`), closing the replay race explicitly.
   - Replays `(since, H]` ascending from PostgreSQL in bounded batches (`replayBatchSize`, default `100`), emitting each delivery as an individual `type: "ball"` frame containing `matchId`, `seq`, `edition`, `innings`, `over`, `ballInOver`, `deliveryInOver`, `legalBall`, `outcome`, `commentaryText`, `commentarySource`, `snapshot`, and `serverTime`.
   - Drains buffered live events above `H` in ascending `seq` order, deduplicates `seq <= lastSentSeq`, automatically repairs any missing `seq` gap from PostgreSQL (both during replay drain and during live mode — never skipping a ball), and switches atomically to `live` mode once the buffer is empty.
   - Serializes writes per socket via an explicit FIFO send pump (`pumpSendQueue`), enforces bounded replay-buffer (`maxBufferEvents`), send-queue (`maxSendQueueSize`), and `bufferedAmount` limits, and closes overloaded slow consumers with retryable code `4008` (`SLOW_CONSUMER_RETRY`) so they resume cleanly from their last contiguous `seq`.
   - Supports distinct `type` values (`ball`, `commentary`, `chat`, `leaderboard`, `summary`, plus `hello`, `pong`, `error`) while keeping all non-ball events strictly outside the delivery cursor (`lastSentSeq`).
2. **Immediate Post-Commit Redis & Direct Fan-Out (`apps/server/src/lib/realtimeBus.ts`, `deliveryService.ts`, `worker/simulator.ts`, `app.ts`, `routes/matches.ts`)**:
   - Publishes committed `ball` events immediately after PostgreSQL commit without any LLM call: zero-millisecond local fast path for same-hub writes (`POST /api/matches/:id/simulate`, `POST /api/matches/:id/chat`) plus Redis Pub/Sub (`krikbuzz:match-events:<ns>:<matchId>`) with `originId` self-echo suppression for cross-process fan-out from the independent `SimulatorWorker`.
   - Marks dispatched `event_outbox` rows `published_at = now()` best-effort post-dispatch.
3. **Resilient Web Realtime Stream Client (`apps/web/src/lib/streamState.ts`, `apps/web/src/lib/api.ts`, `apps/web/src/App.tsx`)**:
   - Initializes from consistent REST snapshot (`GET /api/matches`) + bounded recent ball window (`lastSeq - 24`) so initial page load never reads the entire history.
   - Tracks `lastContiguousSeq` per match, reconnects with bounded exponential backoff + jitter (`500ms -> 15s`), discards duplicates, buffers out-of-order future balls and repairs gaps via `GET /api/matches/:id/balls?since=<cursor>`.
   - Displays explicit **Live**, **Catching up**, **Reconnecting**, and **Offline** states, responds to browser `online`/`offline` events, restores current chat, leaderboard, and recent commentary patches after every disconnect, and keeps non-ball events outside the delivery cursor.
4. **Repeatable 50-Client Benchmark (`scripts/verify-50-clients.ts`, `docs/BENCHMARKS.md`)**:
   - Runnable via `npm run verify:50clients`; forces a delivery mid-replay at `H=12`, disconnects 10 clients across the Innings 1 -> Innings 2 boundary and reconnects them while live balls arrive, verifies every single client's exact `seq` array against REST, and enforces zero misses/dupes/reordering plus `< 1000ms` max connected latency.

### Observed Verification Evidence

| Check                                             | Command                                | Observed Result                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------------------------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Format & Lint                                     | `npm run format:check && npm run lint` | Passed (0 errors, 0 warnings)                                                                                                                                                                                                                                                                                                                                                                     |
| Build & Typecheck                                 | `npm run build && npm run typecheck`   | `@krikbuzz/shared`, `@krikbuzz/server`, `@krikbuzz/web` built & typechecked cleanly                                                                                                                                                                                                                                                                                                               |
| Shared & Web unit tests                           | `npm run test:unit`                    | Shared `8/8` passed; Web `9/9` passed (`streamState.test.ts` 3/3 + `drafts.test.ts` 4/4 + `api.test.ts` 2/2)                                                                                                                                                                                                                                                                                      |
| Server unit + integration suite (`krikbuzz_test`) | `npm run test:server`                  | `5 passed (5)`, **`36 passed (36)`**: `phase04.realtime.integration.test.ts` (5/5: explicit replay race during `(since, H]` query, bounded multi-batch replay + live DB gap repair, slow-consumer `4008` close & clean resume, distinct non-ball events outside cursor, 50-client fan-out across innings boundary) + Phase 03 (`6/6`), Phase 02 (`10/10`), Phase 01 (`7/7`), pure reducer (`8/8`) |
| 50-client repeatable benchmark (local loopback)   | `npm run verify:50clients`             | **PASS** — 50 clients (`10` disconnected/reconnected across Innings `1 -> 2`), `1,450/1,450` balls exact vs REST, `0` missing, `0` duplicates, `0` out-of-order, live latency `p50=152ms`, `p95=390ms`, `p99=399ms`, **`max=400ms`** (`client-47`, well under `1000ms`); full report in [docs/BENCHMARKS.md](./BENCHMARKS.md)                                                                     |
| Vite single-origin proxy regression               | `npm run verify:proxy`                 | Verified `/api/health`, `/api/matches`, and native `/ws` via Vite proxy (`http://127.0.0.1:5173 -> http://127.0.0.1:61606`)                                                                                                                                                                                                                                                                       |

### Changed / Added Files (Phase 04)

- Root: `package.json`, `scripts/verify-50-clients.ts`
- `apps/server/`: `src/lib/realtimeBus.ts`, `src/ws/hub.ts`, `src/app.ts`, `src/index.ts`, `src/services/deliveryService.ts`, `src/worker/simulator.ts`, `src/http/routes/matches.ts`, `src/phase04.realtime.integration.test.ts`
- `apps/web/`: `src/lib/{api,streamState,streamState.test}.ts`, `src/App.tsx`
- `docs/`: `BENCHMARKS.md`, `PROGRESS.md`

### Remaining Risks & Known Gaps (Deferred to Subsequent Phases)

1. **Outbox retry dispatcher & Redis interruption reconciliation (Phase 10)**: Immediate post-commit Redis publish marks `event_outbox.published_at`, and `WebSocketHub` repairs live `seq` gaps whenever a newer ball arrives; full periodic outbox retry and Redis-outage last-event reconciliation across 2 hub instances arrive in Phase 10.
2. **Local vs hosted 50-client benchmark scope**: The recorded `400ms` max latency is measured on local loopback (`127.0.0.1`) and includes DB commit time; hosted network RTT and multi-instance fan-out benchmarks will be reported separately in Phases 10 and 12.
3. **Broadcast UI polish (Phase 05)**: Current web client proves the full realtime stream, cursor, reconnect states, and live ball feed cleanly; broadcast visual design, responsive 320–1440px layouts, full scorecard tabs, and runs-per-over chart arrive in Phase 05.

---

## Phase 05 · Broadcast-Quality Match Centre — COMPLETE

**Completed**: 2026-12-27  
**Environment**: Windows (`win32 10.0.26300 x64`, Node.js v22.20.0, Docker PostgreSQL 16 `:5433`, Redis 7 `:6379`, Chromium headless visual audit)

### What Was Implemented

1. **Broadcast Visual Identity, Local Licensed Fonts & Original Stadium Photography**:
   - Applied `#090D11` canvas, `#13191F` surface panels, fine slate borders, off-white typography, `#C5FF45` lime primary actions, and restrained `#E5484D` wicket accents across all components.
   - Installed and bundled locally served licensed fonts (`@fontsource/barlow-condensed` weights 600–800 for condensed tabular scoreboard numerals/headings + `@fontsource/inter` weights 400–700 for crisp UI copy) imported in `apps/web/src/main.tsx` (zero external Google Fonts runtime dependency).
   - Generated original 16:9 floodlit night-stadium photography (clean pitch/stands, zero logos/text/watermarks) saved at `apps/web/public/images/stadium-hero.jpg` and layered beneath a high-contrast dark broadcast gradient in `ScoreboardHero.tsx`.
   - Crafted original angled `K` emblem + `KRIKBUZZ LIVE` wordmark, crisp inline SVG flags for `IND` and `AUS`, and accessible multi-cue (shape + text + color) `DeliveryChip` badges in `apps/web/src/components/BrandAndFlags.tsx`.
2. **Authoritative Scorecard Endpoint (`GET /api/matches/:id/scorecard`)**:
   - Added `MatchScorecardResponseSchema` and supporting Zod schemas to `packages/shared/src/api.ts`, documented in `docs/API.md`, implemented public `GET /api/matches/:id/scorecard` in `apps/server/src/http/routes/matches.ts` backed by PostgreSQL `innings` + `matches` + `deliveries`, and added integration coverage in `apps/server/src/phase03.engine.integration.test.ts`.
3. **Desktop `1440px` & Responsive `768px` / `390px` / `320px` Match Centre**:
   - **Header (`BroadcastHeader.tsx`)**: Compact header with logo, `Match centre`, `Leaderboard`, `Ask the match`, live/stale/reconnect status badge, functional Bell popover toggling foreground wicket alert banners, and Account sign-in/join/sign-out controls (zero dead controls).
   - **Desktop `1440px` Layout (`App.tsx`)**: Centered `max-w-[1280px]` container with `2:1` grid (`lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]`) and `20px` (`gap-5`) spacing; left column pairs the cinematic `ScoreboardHero` above keyboard-accessible (`ArrowLeft`/`ArrowRight`) `Live feed`, `Scorecard`, and `Analysis` tabs; right column pairs `PredictionPanel` directly above `ChatPanel`.
   - **Mobile `390px` / `320px` & Tablet `768px`**: Compact scoreboard first, obvious next-over prediction banner immediately beneath the hero, `IntersectionObserver`-driven `StickyMiniScore` on scroll, safe-area padding (`viewport-fit=cover`, `safe-top`, `safe-bottom`), and 5-destination `MobileBottomNav` (`Match`, `Predict`, `Chat`, `Standings`, `Ask`).
   - **Scoreboard & Feed (`ScoreboardHero.tsx`, `LiveFeedPanel.tsx`)**: Both team flags, bold condensed scores/overs/CRR/RRR/Target/Balls left, last-ball pill, this-over delivery chips, current batters & bowler, restrained pulse on changing `seq` (disabled under `prefers-reduced-motion`), and scroll-preserving `LiveFeedPanel` with unseen counter and lime `↑ Jump to live` button that never steals scroll position.
   - **Complete Scorecard & Analysis (`ScorecardPanel.tsx`, `AnalysisPanel.tsx`)**: Innings switcher, full batting/dismissals/extras/total/yet-to-bat/fall-of-wickets/bowling tables; SVG Runs-per-Over bar chart with color+legend coding, red diamond wicket markers, Powerplay/Middle/Death phase cards, always-present screen-reader text table + toggleable visible table, and clean loading/stale/empty/offline/retry/error states.
   - **Ask Drawer & Leaderboard (`AskDrawer.tsx`, `LeaderboardPanel.tsx`)**: Slide-over `Ask the match` drawer (Escape to close, connected to `POST /api/matches/:id/ask`, handles 429 rate limit + offline states cleanly) and real-data `LeaderboardPanel` (zero fabricated entries).
4. **Automated Visual & Responsive Inspection (`scripts/inspect-responsive-ui.ts`, `npm run verify:ui`)**:
   - Captures rendered production builds at `1440x900` (Live, Scorecard, Analysis + Ask drawer keyboard Esc), `768x1024`, `390x844` (initial + scrolled sticky mini-score), and `320x680`, asserting `overflowPx === 0`, `headerOverlapPx === 0`, `statusText === "Live"`, local fonts loaded (`["Barlow Condensed", "Inter"]`), `heroImageLoaded === true`, and `pageErrors.length === 0`.
   - **Issues Caught & Fixed During Visual Inspection**:
     1. Fixed `320px` header collision between `KRIKBUZZ LIVE` and the `• Live` pill via compact mobile logo sizing and tight mobile gap/padding (`headerOverlapPx: 0` verified across all 4 viewports).
     2. Fixed initial WebSocket handshake race where `setMatches` ran before `cursorRef.current` initialized from the initial snapshot, causing the status pill to linger on `Catching up`; now `cursorRef` and `streamStore` initialize atomically before opening `/ws`, landing immediately on `Live`.
     3. Increased Analysis SVG top headroom (`padTop: 38`, wicket diamonds lifted to `barY - 24`) so red wicket diamonds sit cleanly above run numbers.
     4. Aligned mobile Batter/Bowler header labels (`R (B)` and `W/R (O)`) with visible mobile columns while revealing `4s/6s · SR` and `ECON` at `sm+`.
     5. Upgraded disabled `Lock prediction` / `Send` buttons to crisp high-contrast slate styling so `#C5FF45` lime pops unmistakably once ready, and adjusted `Ov X` badge spacing in `MobileBottomNav`.

### Observed Verification Evidence

| Check                                             | Command                                | Observed Result                                                                                                                                                                                                                                                       |
| ------------------------------------------------- | -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Format & Lint                                     | `npm run format:check && npm run lint` | Passed (0 errors, 0 warnings)                                                                                                                                                                                                                                         |
| Build & Typecheck                                 | `npm run build && npm run typecheck`   | `@krikbuzz/shared`, `@krikbuzz/server`, `@krikbuzz/web` built & typechecked cleanly; Barlow Condensed & Inter `.woff2`/`.woff` bundled locally in `apps/web/dist/assets/` (`index.js` `373.58 kB` / `105.71 kB` gz)                                                   |
| Shared & Web unit tests                           | `npm run test:unit`                    | Shared `8/8` passed; Web `10/10` passed (`streamState.test.ts` 3/3, `drafts.test.ts` 4/4, `AnalysisPanel.test.ts` 1/1, `api.test.ts` 2/2)                                                                                                                             |
| Responsive visual audit (320/390/768/1440px)      | `npm run verify:ui`                    | **PASS** — `overflowPx: 0`, `headerOverlapPx: 0`, `statusText: "Live"`, `loadedFonts: ["Barlow Condensed", "Inter"]`, `heroImageLoaded: true`, `pageErrors: []` across all 4 viewports; `stickyMiniScoreShown: true` at `390px`; all 7 screenshots visually inspected |
| Server unit + integration suite (`krikbuzz_test`) | `npm run test:server`                  | `5 passed (5)`, **`36 passed (36)`** (including new `GET /api/matches/demo/scorecard` innings/batting/bowling/overs assertions in `phase03.engine.integration.test.ts`)                                                                                               |
| Single-origin Vite proxy regression               | `npm run verify:proxy`                 | Verified `/api/health`, `/api/matches`, and native `/ws` via Vite proxy (`http://127.0.0.1:5174 -> http://127.0.0.1:60504`)                                                                                                                                           |

### Changed / Added Files (Phase 05)

- Root: `package.json`, `package-lock.json`, `scripts/inspect-responsive-ui.ts`
- `packages/shared/`: `src/api.ts`
- `apps/server/`: `src/http/routes/matches.ts`, `src/phase03.engine.integration.test.ts`
- `apps/web/`: `index.html`, `package.json`, `public/images/stadium-hero.jpg`, `src/{App.tsx,index.css,main.tsx}`, `src/lib/api.ts`, `src/components/{AnalysisPanel.tsx,AnalysisPanel.test.ts,AskDrawer.tsx,BrandAndFlags.tsx,BroadcastHeader.tsx,LeaderboardPanel.tsx,LiveFeedPanel.tsx,MobileBottomNav.tsx,PredictionAndChat.tsx,ScoreboardHero.tsx,ScorecardPanel.tsx}`
- `docs/`: `API.md`, `PROGRESS.md`

### Remaining Risks & Known Gaps (Deferred to Subsequent Phases)

1. **Prediction settlement & leaderboard scoring (Phase 06)**: `PredictionPanel` and `LeaderboardPanel` are live and wired to real REST/WS payloads; automated server-side settlement (`+10` / `0` points + streak tie-breakers) and `leaderboard` broadcast triggers plug into the Phase 03 hook in Phase 06.
2. **Chat moderation, validation polish & concurrency load tests (Phase 07)**: `ChatPanel` streams real signed-in messages with zero fake chat; abuse controls, spam throttling, and load tests land in Phase 07.
3. **Async AI commentary & grounded Ask intelligence (Phases 08–09)**: `AskDrawer` calls `POST /api/matches/:id/ask` cleanly, currently backed by the Phase 02 deterministic placeholder while full grounded match-state RAG and async commentary worker patching arrive in Phases 08–09.
4. **Background Web Push notifications & offline PWA caching (Phase 11)**: The header Bell popover currently powers live foreground wicket alerts and explicitly notes that background Web Push activates in Phase 11.

---

## Phases 06–12 · Full Product Completion, HA Reliability, PWA/Push/Voice & Release Audit — COMPLETE

**Completed**: 2026-12-27  
**Environment**: Windows (`win32 10.0.26300 x64`, Node.js v22.20.0, Docker PostgreSQL 16 `:5433`, Redis 7 `:6379`)

### Summary of Completed Phases

- **Phase 06 · Predict and Compete (`431f74e`)**:
  - Serialized `POST /api/matches/:id/predictions` on the exact same PostgreSQL `FOR UPDATE` match lock as delivery writes (`apps/server/src/services/predictionService.ts`).
  - Added exact (`+10`), adjacent (`+3`), and miss (`0`) bucket-index scoring (`packages/shared/src/cricket.ts`), idempotent atomic settlement & incomplete/unopened over voiding inside `deliveryService.ts`, `GET /api/matches/:id/predictions/me`, post-commit `leaderboard` broadcasts, and upgraded `PredictionPanel` with one-tap scoring rules, last settled result, and compact standings.
- **Phase 07 · Fan Chat & AI Moderation (`270041c`)**:
  - Created server-only multi-provider LLM adapter (`apps/server/src/lib/llmAdapter.ts`: `gemini`, `groq`, explicit `local_test`, and honest `none` fallback).
  - Implemented fail-closed English/Hindi/Hinglish moderation (`apps/server/src/services/moderationService.ts`) catching obfuscated slurs, spam, and prompt injections (`HTTP 422`) while allowing cricket banter (`"that spell was deadly"`), failing closed (`HTTP 503 MODERATION_UNAVAILABLE`, `retryable: true`) on provider timeout/error, and protecting signup display names.
  - Added `5 messages / 10 seconds / user / match` sliding-window rate limiting (`HTTP 429` + `Retry-After`), paginated `GET /api/matches/:id/chat?limit=&before=`, and quick cricket reactions + scroll-aware new-message counter in `ChatPanel`.
- **Phase 08 · Grounded AI Commentary & Ask (`c7beb31`)**:
  - Added async `CommentaryWorker` (`apps/server/src/worker/commentaryWorker.ts`) that processes `commentary_jobs` with constrained style selection, renders all player names and numbers strictly in code, persists `deliveries.commentary_text`, and broadcasts `type: "commentary"` patches keyed by `seq` without ever blocking live balls.
  - Built grounded `askService.ts` with allowlisted intents, exact tie handling, 0-ball guard, invented-player & weather/future-winner refusals, and prompt-injection protection, paired with tappable evidence chips in `AskDrawer.tsx`.
- **Phase 09 · Signature "What did I miss?" & Innings Highlights (`ecda867`)**:
  - Built pure `buildMissedRecap` (`apps/web/src/lib/recap.ts`) distinguishing total deliveries vs legal balls, splitting across innings/editions, tracking `awayFromSeq` on offline/background transitions, adding a manual `"Last 12 balls recap"` button and scrubbable historical over timeline with one-tap `Back to live`.
  - Built `highlightsService.ts` + `GET /api/matches/:id/highlights` generating and persisting exactly 3 grounded highlights in both English and Hinglish per innings, surviving refresh.
- **Phase 10 · Two-Instance HA Reliability & 100k Scale Plan (`81f973c`)**:
  - Built `OutboxReconcilerWorker` (`apps/server/src/worker/outboxDispatcher.ts`) retrying unpublished outbox rows and reconciling active hubs against PostgreSQL after pub/sub interruptions (including missed final events).
  - Added non-sensitive `GET /api/metrics`, multi-stage production `Dockerfile`, `docker-compose.ha.yml` + `deploy/nginx-ha.conf`, and `docs/SCALE.md` (100,000-fan capacity estimates).
- **Phase 11 · Offline Scorecard (PWA), Web Push & Voice Ask (`a4dddfe`)**:
  - Added installable `manifest.webmanifest`, original SVG icon, app-shell-only `sw.js` (never caching `/api/` or tokens), and IndexedDB public scorecard cache (`apps/web/src/lib/offlineStore.ts`) with honest `Last updated` offline banner.
  - Added server-side `/api/push/{vapid-public-key,subscribe}` routes (`apps/server/src/http/routes/push.ts`) and Voice Ask (`en-IN`/`hi-IN` editable transcript + optional `speechSynthesis` read-aloud) in `AskDrawer.tsx`.
- **Phase 12 · Release, Load Test & Judge Walkthrough**:
  - Added `scripts/load-test.ts` (`npm run load:test`), `scripts/verify-blackbox.ts` (`npm run verify:blackbox`), `render.yaml`, `docs/EVIDENCE.md`, `docs/DEMO.md`, and polished `README.md`.

### Final Observed Verification Evidence (All Phases 01–12)

| Check                                           | Command                                              | Observed Result                                                                                                                                                                                                                                                                                               |
| ----------------------------------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Build, Typecheck & Lint                         | `npm run build && npm run typecheck && npm run lint` | **PASS** (0 errors, 0 warnings across `@krikbuzz/shared`, `@krikbuzz/server`, `@krikbuzz/web`)                                                                                                                                                                                                                |
| Shared & Web Unit Tests                         | `npm run test:unit`                                  | **PASS** — `7` test files, **`20/20`** tests passed (`cricket`, `drafts`, `streamState`, `AnalysisPanel`, `api`, `recap`, `offlineStore`)                                                                                                                                                                     |
| Full Server Integration Suite (`krikbuzz_test`) | `npm run test:server`                                | **PASS** — `10` test files, **`47/47`** tests passed across Phases 01, 02, 03, 04, 06, 07, 08, 09, 10 + pure reducer                                                                                                                                                                                          |
| Independent Black-Box Evaluator Check           | `npm run verify:blackbox`                            | **PASS** — `11/11` contract endpoints + native `/ws` verified                                                                                                                                                                                                                                                 |
| 60-Second 50-Client Native WS Load Test         | `npm run load:test`                                  | **PASS** — `60,000ms` duration, `50` clients (`10` disconnected & reconnected mid-run), `26` committed balls, **`1,300/1,300`** deliveries received, `0` missing, `0` dupes, `0` out-of-order, `p50=87ms`, `p95=260ms`, `p99=644ms`, **`max=650ms`** (`client-50`, `< 1000ms`), `clockRttUncertaintyMs=106ms` |
| Responsive UI Audit (`320–1440px`)              | `npm run verify:ui`                                  | **PASS** — `overflowPx: 0`, `headerOverlapPx: 0`, `statusText: "Live"`, local Barlow Condensed + Inter loaded, `heroImageLoaded: true`                                                                                                                                                                        |

### Remaining Risks & Deployment Notes

1. **Hosted Deployment & GitHub Push**: All local commits (`6e36a9b` -> Phase 12) are ready on `main`; pushing to GitHub and deploying via `render.yaml` / Docker awaits user credentials and authorization.
2. **Optional Live Keys**: Live Gemini/Groq AI (`LLM_PROVIDER`, `LLM_API_KEY`) and background Web Push (`VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`) require environment secrets configured on the hosting platform; without them, clearly labelled deterministic/foreground fallbacks operate cleanly.

---

## Pre-Submission Review Fixes (A, B, C) — COMPLETE (Local Verified; Public Release Pending Authorization)

**Completed**: 2026-12-28  
**Scope**: Addressed every item in `Krikbuzz-Live-Review-Fixes.md` (A1–A3 reproducible bugs, B1–B5 fan-first UX polish, and C local verification). Public site was **not** modified or load-tested without authorization.

### Before & After Evidence

| Item                                         | Before (Reproduced)                                                                                                                                                                                     | After (Fix & Verified Result)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **A1 · Live feed blank page tail**           | `LiveFeedPanel` scroll container lacked `position: relative`, allowing `position: absolute` `.sr-only` spans inside `DeliveryChip` rows to push document height to `4,913px` vs `1,472px` main content. | Added `relative` to both `LiveFeedPanel`'s scroll container and `DeliveryChip`, and replaced inner `.sr-only` spans with single clean `aria-label` attributes on each mark. Verified with 62 deliveries in `npm run verify:ui`: **`blankTailPx: 0`** at `1363×936` (`1300px == 1300px`), `768×1024` (`1447px`), `390×844` (`1701px`), and `360×800` (`1755px`).                                                                                                                                                                                        |
| **A2 · Analysis unfinished over phase math** | `computePhaseBreakdown` counted partial overs as full overs (`slice.length`), reporting `3 ov, RR 6.0` at `8.2` overs instead of `2.2 ov, RR 7.71`.                                                     | Added `legalBalls` tracking per over point (`ov.legalBalls` + live `thisOver.filter(c => c.legalBall).length`), `oversDisplay = formatCompletedOvers(legalBalls)`, and `runRate = legalBalls > 0 ? 6 * runs / legalBalls : null`. Verified all 4 deterministic cases (`6.0+wide -> 0.0 / —`, `7.5 -> 1.5 / 7.64`, `8.2 -> 2.2 / 7.71`, `9.0 -> 3.0 / 6.00`) in `apps/web/src/components/AnalysisPanel.test.ts`.                                                                                                                                        |
| **A3 · Ask Hinglish chase refusal**          | `"India ko jeetne ke liye kitne runs chahiye aur kitni balls bachi hain?"` returned `unsupported` (`OUT OF SCOPE`).                                                                                     | Updated `askService.ts` to distinguish chase equations (`kitne runs chahiye`, `kitne chahiye`, `kitni balls bachi`, `how many off how many`) from future-winner predictions (`India jeetegi kya?`, `kaun jeetega`), and handle 1st innings, live chases, and completed matches cleanly. Verified exact output `"India ko 96 balls mein 165 runs chahiye."` for Target `187` / `22/4` at `4.0` ov in `askService.test.ts` + `phase08.ai.integration.test.ts`.                                                                                           |
| **B1–B5 · Fan-first broadcast UX**           | Feed started low in 2nd innings; `Over 5.4` notation clashed with `4.4`; raw `#seq` and per-row `LIVE` badges cluttered commentary; over selectors (`22px`) and quick reactions (`27px`) were small.    | Added single latest-ball sentence directly under the score band (`ScoreboardHero.tsx`); collapsed previous-innings highlights into `"<Team Total> · 3 highlights"` disclosure (`WhatDidIMissCard.tsx`); grouped feed by over with thin rules, consistent `Over X · Ball Y` notation, evidence scroll+highlight+`Back to live`, and collapsible technical details (`LiveFeedPanel.tsx`, `AskDrawer.tsx`); upgraded prediction buckets to `role="radiogroup"` with arrow keys and enlarged timeline/reaction controls to `min-h-[44px]` with `8px` gaps. |

### Local Verification Results vs Pending Hosted Checks

- **Verified locally (PASS)**:
  - `npm run format:check && npm run lint && npm run build && npm run typecheck`: **0 errors, 0 warnings**
  - `npm run test:unit`: **`21/21`** passed (`packages/shared` `8/8`, `apps/web` `13/13` including A2 assertions)
  - `vitest run` (`phase08.ai.integration.test.ts`, `askService.test.ts`, `phase06.predictions.integration.test.ts`, `phase07.chat.integration.test.ts`): **`11/11`** passed (including A3 Hinglish chase fixture, 10s delayed LLM, predictions, and 422/429 chat moderation)
  - `npm run verify:ui` (62 deliveries across `1363×936`, `768×1024`, `390×844`, `360×800`): **`blankTailPx: 0`**, **`overflowPx: 0`**, **`headerOverlapPx: 0`**, `statusText: "Live"`, screenshots visually inspected.
- **Pending (Requires User Authorization to Push/Deploy)**:
  - Pushing these local fixes to GitHub so Render redeploys `https://krikbuzz-live-uflj.onrender.com`.
  - Render Free tier spins down on inactivity (~50s cold wake-up); for judging without wake-up delay, upgrade the Render Web Service to an always-on instance or ping `/api/health` on a schedule.
  - Authorized hosted 50-client load test (`BASE_URL=... npm run load:test`) and live Gemini/Groq provider smoke test (`LLM_PROVIDER`, `LLM_API_KEY`).

---

## Second-Review Retest Fixes (Issues 1–4) — COMPLETE (Local Verified; Deployed Site Unchanged)

**Completed**: 2026-12-28  
**Scope**: Addressed all four issues from `Krikbuzz-Retest.md` with controlled-fixture regression tests and minimal targeted fixes, preserving scoreboard, feed containment, legal-ball rate math, native WS protocol, and visual identity.

### Root Causes & Targeted Fixes

1. **Deterministic "Last 12 legal balls" manual recap**:
   - **Cause**: Clicking manual recap previously called `GET /api/matches/:id/balls?since=lastSeq-12` with no upper `until` bound and counted raw deliveries; additional balls committing mid-flight pushed the result to 14 deliveries.
   - **Fix**: Added optional inclusive upper bound `until` (`(since, until]`) to `BallsQuerySchema` and `GET /api/matches/:id/balls` (`docs/API.md`), added pure `buildLastLegalBallsRecap()` in `apps/web/src/lib/recap.ts` freezing `(edition, innings, endSeq, endingOversDisplay)` at click time and walking back up to 12 legal balls while retaining extras and counting their runs, and labeled the snapshot with its ending over (`Snapshot through X.Y overs`). Separate `"While you were away"` recap remains strictly bound to genuine missed intervals.
   - **Verified**: `apps/web/src/lib/recap.test.ts` covers `12 legal + 1 wide` (`13` deliveries / `12` legal), `12 legal + 2 no-balls` (`14` deliveries / `12` legal), `5 legal available` (`5` legal actual count), and `2 newer legal balls` arriving mid-flight (strictly frozen at `endSeq`); `phase08.ai.integration.test.ts` verifies `/balls?since=1&until=3` returns `[2, 3]`.
2. **Batting & defending side awareness in Ask + starter suggestions**:
   - **Cause**: `AskDrawer` hardcoded `"India ko jeetne ke liye kitne runs chahiye?"` even while Australia were chasing, and `askService` silently switched teams without explaining roles when the defending side was named.
   - **Fix**: Replaced static prompt with `buildAskStarterPrompts({ battingTeamName, isChase })` bound at render time (`apps/web/src/components/AskDrawer.tsx`) and added `detectMentionedTeam` + `formatChaseAnswer` in `apps/server/src/services/askService.ts`.
   - **Verified**: `apps/server/src/services/askService.test.ts` & `apps/web/src/components/AskDrawer.test.ts` verify `"India 215 defend kar rahi hai. Australia ko 101 balls mein 196 runs chahiye."` at `20/1 (3.1 ov)` chasing `216`, reversed teams, 1st innings, completed match, and unsupported winner refusals.
3. **Innings-scoped over timeline & previous-innings switch**:
   - **Cause**: `App.tsx` deduplicated and sorted over numbers across all innings combined, causing Innings 1 overs `20..16` to appear ahead of Innings 2 overs `10, 9`.
   - **Fix**: Added pure `apps/web/src/lib/timeline.ts` (`selectTimelineOvers`, `filterBallsForTimeline`, `getAvailableTimelineInnings`) scoping strictly by `(edition, innings)` and ordering by latest actual delivery `seq` descending, wired an explicit `Inn 1` / `Inn 2` switcher (loading earlier innings deliveries when needed), and made `Back to live` return to the active innings.
   - **Verified**: `apps/web/src/lib/timeline.test.ts` verifies `[11, 10, 9, 8, 7, 6]` at Innings 2 `10.4` overs and isolates Over 7 per innings.
4. **Unified single-snapshot chart accessible summary**:
   - **Cause**: `AnalysisPanel` mixed `scorecard` (`activeInnings.runs` + completed overs) with `match.snapshot.thisOver`, letting `aria-label` announce `57/3` while plotted bars showed `54/3` during a lagging scorecard refresh.
   - **Fix**: Added `buildAnalysisViewModel()` in `apps/web/src/components/AnalysisPanel.tsx` deriving partial-over remainders, plotted bars, table, phase totals, and `aria-label`/`<desc>` from ONE single `activeInnings` snapshot, disclosing `(<overs> ov · updating…)` when `scorecard.lastSeq < match.lastSeq`, plus request-nonce ordering in `App.tsx`.
   - **Verified**: `apps/web/src/components/AnalysisPanel.test.ts` reproduces `scorecard` at `7.0` (`54/3`) vs live match at `7.1` (`57/3`) and verifies all chart figures and `chartSummaryText` strictly agree on `54/3` at `7.0 overs` with `isLagging: true`.

### Checks Actually Run (Local)

- `npm run format:check`, `npm run lint`, `npm run build`, `npm run typecheck`: **PASS** (0 errors, 0 warnings)
- `npm run test:unit`: **PASS** — `9` files, **`25/25`** tests (`@krikbuzz/shared` `8/8`, `@krikbuzz/web` `17/17`)
- `npm run test:server`: **PASS** — `11` files, **`50/50`** tests (full Phase 01–10 contract + integration suite + `askService.test.ts`)
- `npm run verify:ui`: **PASS** — `blankTailPx: 0`, `overflowPx: 0`, `headerOverlapPx: 0`, `statusText: "Live"`, `Last 12 legal balls` verified across `1363×936`, `768×1024`, `390×844`, `360×800`
- `npm run verify:blackbox`: **PASS** — `11/11` independent contract endpoint + `/ws` checks
- **Not run / unchanged**: Deployed site (`https://krikbuzz-live-uflj.onrender.com`) was **not** updated or load-tested; push/deploy awaits user authorization.

---

## Live-Update Sync Fixes (Analysis Cursor Gate & No-Reload Highlights) — COMPLETE (Local Verified)

**Completed**: 2026-12-28  
**Scope**: Addressed both observations in `Krikbuzz-Live-Sync-Fixes.md` with controlled regression tests and minimal targeted fixes. Production data and the deployed site were left unchanged.

### Root Causes & Fixes

1. **Keep Analysis from showing a future ball (`apps/web/src/lib/analysisSync.ts`, `App.tsx`)**:
   - **Cause**: `GET /api/matches/:id/scorecard` could read a newly committed ball (`seq = N+1`, e.g., `54/1 at 5.2`) before the WebSocket `ball` frame for `N+1` arrived on the client, promoting the future scorecard while the headline scoreboard was still at `N` (`53/1 at 5.1`).
   - **Fix**: Added pure cursor-gated `ScorecardSyncState` (`receiveScorecardResponse`, `advanceLiveCursor`, `hasPendingFutureScorecard`) scoping responses by `(matchId, edition, lastSeq)`. Any scorecard ahead of the applied live WS cursor is buffered in `bufferedFuture` and promoted immediately once the matching live ball commits (or triggers the existing `/balls?since=<cursor>` replay path if a gap persists > `1200ms`). Late out-of-order responses never roll back a newer chart, wide/no-ball deliveries (same over label, higher `seq`) stay gated by `seq`, and deliberately selecting earlier Innings 1 never marks lag against Innings 2.
   - **Tests**: `apps/web/src/lib/analysisSync.test.ts` (`2/2` pass: `53/1 (5.1)` vs future `54/1 (5.2)` buffering + promotion, wide/no-ball same-over gating, out-of-order rejection, both innings switches, edition rollover).
2. **Make the three highlights appear without a page refresh (`apps/web/src/lib/highlightsSync.ts`, `App.tsx`, `apps/server/src/worker/simulator.ts`, `apps/server/src/index.ts`)**:
   - **Cause**: Embedded `SimulatorWorker` published `summary` only through Redis Pub/Sub (without `localBroadcast` or shared `hubApp.publisher`), and the web client only called `fetchHighlights()` once on initial load — never reconciling on innings transition, reconnect, or bounded retry when generation was still pending, nor pruning stale prior-edition summaries.
   - **Fix**: Wired `publisher: hubApp.publisher` + `localBroadcast` into embedded `SimulatorWorker` (0ms direct delivery to connected tabs + zero self-echo via shared `originId`), added pure keyed `HighlightsStore` (`mergeSummaryEvents`, `selectPreviousInningsHighlights`, `prunePriorEditionHighlights`, `needsPreviousInningsHighlightsReconcile`), and wired transition + reconnect reconciliation with bounded retry `[500, 1500, 3000, 5000]` ms in `App.tsx`.
   - **Tests**: `apps/web/src/lib/highlightsSync.test.ts` (`2/2` pass: delayed summary arriving during Innings 2, duplicate suppression, prior-edition rejection & pruning) + `apps/server/src/phase09.highlights.integration.test.ts` (`2/2` pass: already-open tab connected to embedded `SimulatorWorker` receives all 3 Innings 1 highlights live without reload and matches fresh guest REST read).

### Observed Verification Results (Local Only)

- `npm run format:check`, `npm run lint`, `npm run build`, `npm run typecheck`: **PASS** (0 errors, 0 warnings)
- `npm run test:unit`: **PASS** — `11` files, **`29/29`** tests (`@krikbuzz/shared` `8/8`, `@krikbuzz/web` `21/21` including `analysisSync.test.ts` & `highlightsSync.test.ts`)
- Server integration suites (`phase09.highlights`, `phase04.realtime`, `phase10.ha`, `phase08.ai`): **PASS** — `4` files, **`10/10`** tests
- `npm run verify:ui`: **PASS** across `1363×936`, `768×1024`, `390×844`, `360×800` (`blankTailPx: 0`, `overflowPx: 0`, `headerOverlapPx: 0`, `statusText: "Live"`)
- **Not run**: No deployment, push, or hosted load test was executed.
