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
