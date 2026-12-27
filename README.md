# Krikbuzz Live

Mobile-first live cricket match centre engineered for unreliable connections (India AI Open).

## Quick Local Startup

Prerequisites: Node.js >= 20, npm >= 10, Docker Desktop (or local PostgreSQL 16 + Redis 7).

```bash
# 1. Start PostgreSQL 16 (creates krikbuzz & krikbuzz_test) and Redis 7
docker compose up -d

# 2. Configure local environment
cp .env.example .env

# 3. Install workspace dependencies and build shared contracts
npm install
npm run build

# 4. Run database migrations and seed the demo simulation match (idempotent)
npm run db:migrate
npm run db:seed

# 5. Start hub (:4000), independent simulator worker, and Vite dev server (:5173)
npm run dev
```

Open `http://127.0.0.1:5173` — Vite proxies both `/api/*` (HTTP) and `/ws` (native WebSocket) through one origin to the Node hub at `http://127.0.0.1:4000`.

### Individual Services & Admin CLI

- Hub (HTTP + native WS `/ws`): `npm run dev:server`
- Independent simulator worker: `npm run dev:worker`
- Web frontend (Vite): `npm run dev:web`
- Provision or promote an admin (server-side only, zero hard-coded credentials):
  ```bash
  npm run admin:provision -- --email ops@example.com --name "Match Ops" --password "<strong-password>"
  ```

## Verification Commands

```bash
npm run format:check   # Prettier check
npm run lint           # ESLint check
npm run typecheck      # Strict TypeScript check across all workspaces
npm run build          # Build shared, server, and web bundles
npm test               # Shared unit tests, isolated-DB server integration tests, web unit tests
npm run verify:proxy   # End-to-end single-origin HTTP + WS check through the Vite dev proxy
```

## Documentation

- [docs/API.md](docs/API.md) — Full HTTP & WebSocket contract, domain conventions, and event schemas
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — Monorepo architecture, single-origin routing, and schema overview
- [docs/PROGRESS.md](docs/PROGRESS.md) — Phase-by-phase evidence, verification logs, and remaining risks
