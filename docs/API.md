# Krikbuzz Live — API & Realtime Contract

This document is the authoritative HTTP and WebSocket contract for Krikbuzz Live.

- **No `/v1` prefix** — all REST endpoints live directly under `/api/...`.
- **No Socket.IO framing** — realtime streaming uses native RFC 6455 WebSockets at `/ws`.
- **No auth wall on public scores** — matches, balls, leaderboard, and chat history are publicly readable.
- **JSON & Bearer tokens** — protected endpoints accept `Authorization: Bearer <token>` and `Content-Type: application/json`.

---

## Core Domain Conventions

### 1. One-Based Innings and Over Numbers

- **`innings`** is **1-based**: `1` (first innings) or `2` (second innings / chase).
- **`over`** in API requests, deliveries, and predictions is **1-based**: `1` through `20` for T20.
  - Example: The very first legal delivery of an innings is `innings: 1, over: 1, ballInOver: 1`.
  - Example: `POST /api/matches/demo/predictions` with `{ "innings": 1, "over": 16, "bucket": "6-10" }` predicts the 16th over (spanning legal balls 91–96 plus any extras bowled in that over).

### 2. Zero-Based Completed Overs Display

- **`snapshot.score.oversDisplay`** uses standard cricket broadcast **zero-based completed overs** computed from legal balls only:
  - `completedOvers = Math.floor(legalBalls / 6)`
  - `ballsInCurrentOver = legalBalls % 6`
  - `oversDisplay = "${completedOvers}.${ballsInCurrentOver}"`
- Examples:
  - Start of innings (`0` legal balls): `oversDisplay: "0.0"`, `currentOver: 1`.
  - After 3 legal balls in over 15 (`87` legal balls): `oversDisplay: "14.3"`, `currentOver: 15`.
  - After all 20 overs (`120` legal balls): `oversDisplay: "20.0"`.

### 3. Internal Edition ID & Monotonic `seq`

- Match `demo` runs continuously as a clearly labelled T20 simulation (`India vs Australia`).
- Every time a simulated match finishes and loops into a new simulated match, **`currentEdition` increments by 1** (`1, 2, 3, ...`) and a new row is created in `match_editions`.
- **`seq` NEVER resets** across innings, server restarts, or simulation editions. Every delivery in `deliveries` has a globally unique, strictly increasing `(match_id, seq)` cursor so reconnecting clients can always resume with `since=<lastSeq>`.
- Predictions and leaderboard standings are scoped by `(match_id, edition)` so each loop starts a clean competition while preserving historical records.

### 4. Server-Computed `nextPrediction`

- Every match summary and snapshot includes a server-computed `nextPrediction` object so clients never guess which over is open:
  - Before the first delivery (legal or wide/no-ball) of `currentOver`, `currentOver` itself is open (`deliveriesInCurrentOver === 0`).
  - As soon as the first delivery of `currentOver` is bowled (`deliveriesInCurrentOver >= 1`), `currentOver` is locked and `currentOver + 1` opens (unless `currentOver === oversLimit`, in which case `open: false, closedReason: "final_over_in_progress"`).
  - During `innings_break` after innings 1, `innings: 2, over: 1` is open.
  - When `status === "completed"`, `open: false, closedReason: "match_completed"`.

```json
{
  "open": true,
  "edition": 1,
  "innings": 1,
  "over": 1,
  "buckets": ["0-5", "6-10", "11+"],
  "locksAt": "Locks on first delivery of over 1",
  "legalBallsUntilOverStarts": 0,
  "closedReason": null
}
```

### 5. Documented Cricket Scoring & Dismissal Rules (Phase 03)

- **Legal vs Illegal Deliveries**:
  - `none` (normal ball), `bye`, and `leg_bye` advance `legalBalls` (+1) and bowler `legalBalls` (+1).
  - `wide` and `no_ball` add extra runs without advancing `legalBalls` or bowler `legalBalls`.
  - Under ICC rules, `no_ball` counts as a ball faced by the batter and runs off the bat count toward batter totals/boundaries; `wide` does not count as a ball faced.
  - `bye` and `leg_bye` count toward team runs and over runs, but do **not** count toward bowler `runsConceded` (so a 6-legal-ball over with only byes/dots is still a maiden).
- **Free Hit Progression**:
  - Any `no_ball` sets `freeHit = true` for the next delivery.
  - A `wide` or `no_ball` bowled on a free hit carries `freeHit = true` forward until a legal delivery is bowled.
- **Supported Dismissals & Legality**:
  - `bowled`, `caught`, `lbw`: legal `none` delivery only; **disallowed** on wides, no-balls, and free hits; bowler credited with wicket.
  - `stumped`: allowed on `none` or `wide`; **disallowed** on no-balls and free hits; bowler credited with wicket.
  - `run_out`: allowed on **any** delivery (including wides, no-balls, byes, leg-byes, and free hits); bowler is **not** credited with the wicket.
- **Strike & Over Completion**:
  - Odd runs completed swap striker/non-striker; completing the 6th legal ball swaps ends again (so an over ending on an odd run keeps the same batter on strike for Over `N+1`).
  - Bowlers rotate deterministically without bowling consecutive overs and respecting the T20 4-over (`24` legal balls) cap.
- **Innings & Edition Transitions**:
  - Innings ends at 10 wickets, 120 legal balls (`20.0 ov`), or when the chasing team reaches `target = innings1.runs + 1`.
  - Ties (`innings2.runs === target - 1` at innings end) are recorded with `winnerTeamCode: null`.
  - Simulation match `demo` automatically opens `edition = currentEdition + 1` on the next scheduled tick without ever resetting `seq`, keeping all historic deliveries queryable.

---

## Standard Error Envelope

All error responses return a consistent JSON structure:

```json
{
  "error": {
    "code": "NOT_FOUND",
    "message": "Match \"unknown\" was not found.",
    "details": [{ "path": "id", "message": "Required" }],
    "retryable": false
  }
}
```

| Error Code                 | HTTP Status | Meaning                                                                                  |
| -------------------------- | ----------- | ---------------------------------------------------------------------------------------- |
| `VALIDATION_ERROR`         | `400`       | Invalid query parameters, JSON syntax, or body schema                                    |
| `UNAUTHORIZED`             | `401`       | Missing, invalid, expired, or revoked Bearer token                                       |
| `FORBIDDEN`                | `403`       | Authenticated user lacks required role (e.g., non-admin calling simulate)                |
| `NOT_FOUND`                | `404`       | Match, route, or resource does not exist                                                 |
| `CONFLICT`                 | `409`       | Duplicate unique resource (e.g., existing email)                                         |
| `PREDICTION_CLOSED`        | `409`       | Target over has already started or is not the next eligible over                         |
| `PREDICTION_STALE_EDITION` | `409`       | Submitted edition no longer matches active match edition                                 |
| `PREDICTION_DUPLICATE`     | `409`       | User already locked a prediction for `(match, edition, innings, over)`                   |
| `PAYLOAD_TOO_LARGE`        | `413`       | Request body exceeds server JSON size limit (`8kb` on `/api/auth/*`, `32kb` on `/api/*`) |
| `MODERATION_BLOCKED`       | `422`       | Chat or display content rejected by moderation                                           |
| `RATE_LIMITED`             | `429`       | Sliding-window rate limit or quota exceeded (includes `Retry-After` header)              |
| `MODERATION_UNAVAILABLE`   | `503`       | Moderation provider timed out/failed (retryable; never publishes unchecked content)      |
| `SERVICE_UNAVAILABLE`      | `503`       | Upstream dependency temporarily unavailable                                              |
| `INTERNAL_ERROR`           | `500`       | Unexpected server failure                                                                |

---

## REST Endpoints

### Implemented in Phase 01

#### `GET /api/health`

Exact evaluator liveness check.

- **Auth**: Public
- **Status Codes**: `200 OK`
- **Response**:

```json
{
  "status": "ok"
}
```

#### `GET /api/health/ready`

Operational dependency check (PostgreSQL and Redis).

- **Auth**: Public
- **Status Codes**: `200 OK` (all dependencies healthy) | `503 Service Unavailable` (degraded)
- **Response**:

```json
{
  "status": "ready",
  "dependencies": {
    "postgres": "ok",
    "redis": "ok"
  }
}
```

#### `GET /api/matches`

Returns all matches, including the seeded `demo` T20 simulation (`India vs Australia`), with playing XIs, committed snapshot, and server-computed `nextPrediction`.

- **Auth**: Public
- **Status Codes**: `200 OK`
- **Response Example**:

```json
{
  "matches": [
    {
      "id": "demo",
      "slug": "ind-vs-aus-t20-demo",
      "title": "India vs Australia",
      "format": "T20",
      "status": "live",
      "isSimulation": true,
      "simulationLabel": "T20 Simulation · Continuous Demo",
      "oversLimit": 20,
      "venue": {
        "name": "Wankhede Stadium",
        "city": "Mumbai",
        "country": "India"
      },
      "teams": {
        "home": {
          "code": "IND",
          "name": "India",
          "shortName": "IND",
          "primaryColor": "#1D63ED",
          "accentColor": "#FF9933",
          "players": ["...11 players..."]
        },
        "away": {
          "code": "AUS",
          "name": "Australia",
          "shortName": "AUS",
          "primaryColor": "#F5C400",
          "accentColor": "#006A4E",
          "players": ["...11 players..."]
        }
      },
      "currentEdition": 1,
      "currentInnings": 1,
      "lastSeq": 0,
      "nextPrediction": {
        "open": true,
        "edition": 1,
        "innings": 1,
        "over": 1,
        "buckets": ["0-5", "6-10", "11+"],
        "locksAt": "Locks on first delivery of over 1",
        "legalBallsUntilOverStarts": 0,
        "closedReason": null
      },
      "snapshot": {
        "matchId": "demo",
        "lastSeq": 0,
        "edition": 1,
        "innings": 1,
        "status": "live",
        "battingTeamCode": "IND",
        "bowlingTeamCode": "AUS",
        "score": {
          "innings": 1,
          "battingTeamCode": "IND",
          "bowlingTeamCode": "AUS",
          "runs": 0,
          "wickets": 0,
          "legalBalls": 0,
          "oversDisplay": "0.0",
          "completedOvers": 0,
          "ballsInCurrentOver": 0,
          "currentOver": 1,
          "deliveriesInCurrentOver": 0,
          "status": "live"
        },
        "firstInningsSummary": null,
        "target": null,
        "runsNeeded": null,
        "ballsRemaining": 120,
        "crr": 0,
        "rrr": null,
        "freeHit": false,
        "batters": [
          {
            "playerId": "ind-rohit",
            "name": "Rohit Sharma",
            "shortName": "R. Sharma",
            "runs": 0,
            "balls": 0,
            "fours": 0,
            "sixes": 0,
            "strikeRate": 0,
            "onStrike": true
          },
          {
            "playerId": "ind-jaiswal",
            "name": "Yashasvi Jaiswal",
            "shortName": "Y. Jaiswal",
            "runs": 0,
            "balls": 0,
            "fours": 0,
            "sixes": 0,
            "strikeRate": 0,
            "onStrike": false
          }
        ],
        "bowler": {
          "playerId": "aus-starc",
          "name": "Mitchell Starc",
          "shortName": "M. Starc",
          "overs": "0.0",
          "legalBalls": 0,
          "maidens": 0,
          "runsConceded": 0,
          "wickets": 0,
          "economy": 0
        },
        "thisOver": [],
        "lastDeliveryOutcome": null,
        "situationText": "India won the toss and elected to bat first · Awaiting first delivery",
        "resultText": null,
        "nextPrediction": {
          "open": true,
          "edition": 1,
          "innings": 1,
          "over": 1,
          "buckets": ["0-5", "6-10", "11+"],
          "locksAt": "Locks on first delivery of over 1",
          "legalBallsUntilOverStarts": 0,
          "closedReason": null
        },
        "updatedAt": "2026-12-27T00:00:00.000Z"
      },
      "updatedAt": "2026-12-27T00:00:00.000Z"
    }
  ]
}
```

#### `GET /api/matches/:id`

Returns a single match by ID.

- **Auth**: Public
- **Status Codes**: `200 OK` | `404 Not Found`
- **Response**: `{ "match": MatchSummary }`

---

### Implemented in Phase 02 (Authentication, Sessions & RBAC)

Security guarantees:

- **Normalized email uniqueness**: emails are trimmed and lowercased before storage and lookup (`users_email_lower_uidx`).
- **Argon2id password hashing**: OWASP baseline (`memoryCost=19456`, `timeCost=2`, `parallelism=1`).
- **Expiring opaque sessions**: 256-bit `base64url` Bearer tokens; only SHA-256 `token_hash` is persisted in `sessions`.
- **Generic login failures**: missing email and wrong password return the exact same `401 UNAUTHORIZED` response (`"Invalid email or password."`) with dummy Argon2id verification on missing email.
- **Zero credential leaks**: `passwordHash` and `tokenHash` are never serialized in responses or logs; `Cache-Control: no-store` is set on `/api/auth/*`.
- **Role safety**: public signup unconditionally assigns `role: "fan"` and strips any injected `role`. Admins are provisioned strictly through the server-side CLI (`npm run admin:provision`).

#### `POST /api/auth/signup`

- **Auth**: Public (rate-limited per IP; `8kb` payload cap)
- **Request**: `{ "email": "fan@example.com", "password": "StrongPassword123", "name": "Aarav" }`
- **Status Codes**: `201 Created` | `400 Validation Error` | `409 Conflict` | `413 Payload Too Large` | `429 Rate Limited`
- **Response**:

```json
{
  "token": "<high-entropy-opaque-bearer-token>",
  "user": {
    "id": "3f8c2a6b-11a7-46c0-87dd-2f89ad8f0123",
    "name": "Aarav",
    "email": "fan@example.com",
    "role": "fan"
  }
}
```

#### `POST /api/auth/login`

- **Auth**: Public (rate-limited per IP; `8kb` payload cap)
- **Request**: `{ "email": "fan@example.com", "password": "StrongPassword123" }`
- **Status Codes**: `200 OK` | `400 Validation Error` | `401 Unauthorized` | `413 Payload Too Large` | `429 Rate Limited`
- **Response**: `{ "token": "<opaque-bearer-token>", "user": { "id", "name", "email", "role" } }`

#### `POST /api/auth/logout`

- **Auth**: Bearer token (`fan` or `admin`)
- **Status Codes**: `204 No Content` | `401 Unauthorized`
- **Behavior**: Marks the session `revoked_at = now()`; subsequent requests using that token return `401`.

#### `GET /api/auth/me`

- **Auth**: Bearer token (`fan` or `admin`)
- **Status Codes**: `200 OK` | `401 Unauthorized`
- **Response**: `{ "user": { "id", "name", "email", "role" } }`

#### Enforced Permission Matrix (Live in Phase 02)

| Method & Path                                          | Access                   | Notes                                                                                                                                  |
| ------------------------------------------------------ | ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/health`, `/api/matches`, `:id`               | Public                   | Live public reads                                                                                                                      |
| `GET /api/matches/:id/scorecard`                       | Public                   | Full edition innings scorecard (batting, bowling, extras, fall of wickets, per-over totals)                                            |
| `GET /api/matches/:id/balls?since=<seq>[&until=<seq>]` | Public                   | Ascending `deliveries` where `seq > since` (half-open `(since, until]` when optional `until` is given) across all innings and editions |
| `GET /api/matches/:id/leaderboard`                     | Public                   | Settled edition standings, never exposes emails (settlement arrives in Phase 06)                                                       |
| `GET /api/matches/:id/chat`                            | Public                   | Recent approved messages, never exposes emails (cursor pagination & moderation arrive in Phase 07)                                     |
| `POST /api/matches/:id/predictions`                    | `fan` or `admin` Bearer  | Validates open server `nextPrediction` & edition; `401` anonymous (match-lock & settlement in Phase 06)                                |
| `POST /api/matches/:id/chat`                           | `fan` or `admin` Bearer  | `401` anonymous (5-in-10s sliding window + AI moderation + WS broadcast arrive in Phase 07)                                            |
| `POST /api/matches/:id/simulate`                       | `admin` Bearer only      | `401` anonymous, `403` fan, `200` admin — shares the locked serialized write path with SimulatorWorker                                 |
| `POST /api/matches/:id/ask`                            | Public (quota-protected) | No auth wall; sliding-window quota per user/IP (`429` + `Retry-After`); full LLM intent router Phase 08                                |

---

### Admin Provisioning CLI (Server-Side Only)

Admins cannot be created via public signup and no hard-coded admin credentials exist in the codebase. Provision or promote an admin directly on the server:

```bash
npm run admin:provision -- --email ops@example.com --name "Match Ops" --password "<strong-password>"
```

Alternatively, pass `ADMIN_EMAIL`, `ADMIN_NAME`, and `ADMIN_PASSWORD` via environment variables or omit them in an interactive terminal to be prompted.

---

## Native WebSocket Contract

### Endpoint

`WS /ws?matchId=<id>&since=<seq>`

- Routed through the **same origin** as HTTP (via Vite dev proxy in development, Express/reverse proxy in production).
- **Query validation**:
  - `matchId`: required non-empty string; must exist in `matches`.
  - `since`: optional non-negative integer (defaults to `0`).
- **Origin validation**: If a browser sends an `Origin` header, it must match `CORS_ORIGIN` or the request `Host`. Disallowed origins receive HTTP `403 Forbidden` during upgrade.
- **Heartbeat**: Server sends RFC 6455 ping frames periodically; clients may also send `{"type":"ping"}` and receive `{"type":"pong","serverTime":"..."}`.

### Close Codes

| Code   | Constant              | Meaning                                                                |
| ------ | --------------------- | ---------------------------------------------------------------------- |
| `1000` | `NORMAL`              | Clean disconnect                                                       |
| `1001` | `GOING_AWAY`          | Server shutting down gracefully                                        |
| `4000` | `INVALID_PARAMS`      | Missing/invalid `matchId` or negative/non-integer `since`              |
| `4003` | `INVALID_ORIGIN`      | Disallowed `Origin`                                                    |
| `4004` | `MATCH_NOT_FOUND`     | Requested `matchId` does not exist                                     |
| `4008` | `SLOW_CONSUMER_RETRY` | Client send queue exceeded bound; reconnect with last contiguous `seq` |

### Server-to-Client Event Payloads

Every message is an individual JSON object with a top-level `type` discriminator:

#### `hello` (Phase 01+)

Sent immediately after validating the match and registering the socket:

```json
{
  "type": "hello",
  "matchId": "demo",
  "edition": 1,
  "lastSeq": 0,
  "since": 0,
  "nextPrediction": {
    "open": true,
    "edition": 1,
    "innings": 1,
    "over": 1,
    "buckets": ["0-5", "6-10", "11+"],
    "locksAt": "Locks on first delivery of over 1",
    "legalBallsUntilOverStarts": 0,
    "closedReason": null
  },
  "serverTime": "2026-12-27T00:00:00.000Z"
}
```

#### `ball` (Phase 04+)

Individual delivery event delivered in strictly increasing `seq` order:

```json
{
  "type": "ball",
  "matchId": "demo",
  "seq": 1,
  "edition": 1,
  "innings": 1,
  "over": 1,
  "ballInOver": 1,
  "deliveryInOver": 1,
  "legalBall": true,
  "outcome": {
    "runsBat": 4,
    "runsExtra": 0,
    "runsTotal": 4,
    "extraType": "none",
    "isWicket": false,
    "wicketType": null,
    "dismissedPlayerId": null,
    "isBoundary": true,
    "boundaryType": "4",
    "isFreeHit": false,
    "outcomeCode": "4"
  },
  "commentaryText": "M. Starc to R. Sharma, FOUR runs.",
  "commentarySource": "deterministic",
  "snapshot": { "...MatchSnapshot..." },
  "serverTime": "2026-12-27T00:00:02.400Z"
}
```

#### `commentary` (Phase 08+)

Asynchronous grounded AI commentary patch keyed by `seq` (never emits a duplicate `ball` event):

```json
{
  "type": "commentary",
  "matchId": "demo",
  "seq": 1,
  "text": "Starc pitches up outside off and Rohit leans into a crisp boundary for four.",
  "source": "ai",
  "serverTime": "2026-12-27T00:00:03.100Z"
}
```

#### `chat` (Phase 07+)

Approved moderated fan message (never includes email):

```json
{
  "type": "chat",
  "matchId": "demo",
  "message": {
    "id": "9a0d2d7b-6e8b-4a56-9a3f-f254f7be9f10",
    "matchId": "demo",
    "userId": "3f8c2a6b-11a7-46c0-87dd-2f89ad8f0123",
    "authorName": "Aarav",
    "text": "What a start by Rohit!",
    "createdAt": "2026-12-27T00:00:05.000Z"
  },
  "serverTime": "2026-12-27T00:00:05.050Z"
}
```

#### `leaderboard` (Phase 06+)

Post-commit standings broadcast after over settlement:

```json
{
  "type": "leaderboard",
  "matchId": "demo",
  "edition": 1,
  "settledInnings": 1,
  "settledOver": 1,
  "entries": [
    {
      "rank": 1,
      "userId": "3f8c2a6b-11a7-46c0-87dd-2f89ad8f0123",
      "name": "Aarav",
      "points": 10,
      "exactHits": 1,
      "totalPredictions": 1
    }
  ],
  "serverTime": "2026-12-27T00:00:15.000Z"
}
```

#### `summary` (Phase 09+)

Grounded 3-highlight innings summary:

```json
{
  "type": "summary",
  "matchId": "demo",
  "edition": 1,
  "innings": 1,
  "language": "en",
  "items": [
    {
      "id": "h1",
      "category": "batting",
      "text": "Rohit Sharma top-scored with 64 off 38.",
      "seqRefs": [42, 71]
    },
    {
      "id": "h2",
      "category": "bowling",
      "text": "Mitchell Starc led Australia with 3/28.",
      "seqRefs": [18, 99, 114]
    },
    {
      "id": "h3",
      "category": "turning_point",
      "text": "Over 17 yielded 22 runs to swing momentum.",
      "seqRefs": [97, 98, 100]
    }
  ],
  "source": "ai",
  "asOfSeq": 124,
  "serverTime": "2026-12-27T00:05:00.000Z"
}
```

#### `error` and `pong` (Phase 01+)

```json
{
  "type": "error",
  "code": "NOT_FOUND",
  "message": "Match \"unknown\" was not found.",
  "retryable": false,
  "serverTime": "2026-12-27T00:00:00.000Z"
}
```

```json
{
  "type": "pong",
  "serverTime": "2026-12-27T00:00:00.000Z"
}
```
