import type { AddressInfo } from 'node:net';
import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import {
  ApiErrorResponseSchema,
  HealthResponseSchema,
  MatchesListResponseSchema,
  WS_CLOSE_CODES,
  WsServerEventSchema,
  type WsServerEvent,
} from '@krikbuzz/shared';
import { createHubApp, type RunningHubApp } from './app.js';
import { loadEnv } from './config/env.js';
import { DEMO_MATCH_ID, buildInitialDemoSnapshot } from './db/demoFixture.js';
import {
  chatMessages,
  deliveries,
  innings,
  matchEditions,
  matches,
  predictions,
  users,
} from './db/schema.js';
import { seedDatabase } from './db/seed.js';
import { createLogger } from './lib/logger.js';
import { createRedisHandle, type RedisHandle } from './lib/redis.js';
import { setupIsolatedTestDb, type IsolatedTestDb } from './test/testDb.js';
import { SimulatorWorker } from './worker/simulator.js';

function waitForWsMessage(ws: WebSocket): Promise<WsServerEvent> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Timed out waiting for WS message')), 5000);
    ws.once('message', (data) => {
      clearTimeout(timeout);
      try {
        resolve(WsServerEventSchema.parse(JSON.parse(data.toString())));
      } catch (err) {
        reject(err);
      }
    });
    ws.once('error', (err) => {
      clearTimeout(timeout);
      reject(err);
    });
  });
}

function waitForWsClose(ws: WebSocket): Promise<{ code: number; reason: string }> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Timed out waiting for WS close')), 5000);
    ws.once('close', (code, reason) => {
      clearTimeout(timeout);
      resolve({ code, reason: reason.toString() });
    });
  });
}

describe('Phase 01 · Foundation, migrations, seed, HTTP and native WebSocket contract', () => {
  let testDb: IsolatedTestDb;
  let redis: RedisHandle;
  let hub: RunningHubApp;
  let baseUrl: string;
  let wsBaseUrl: string;

  beforeAll(async () => {
    const env = loadEnv({ NODE_ENV: 'test', LOG_LEVEL: 'silent' });
    const logger = createLogger('test', 'silent');
    testDb = await setupIsolatedTestDb();
    redis = createRedisHandle(env.REDIS_URL, logger);

    // Verify migrations succeed cleanly on a completely empty database
    await testDb.resetSchemaAndMigrate();

    hub = createHubApp({
      db: testDb.handle.db,
      redis,
      env,
      logger,
      serveStaticWeb: false,
    });

    await new Promise<void>((resolve) => {
      hub.server.listen(0, '127.0.0.1', () => resolve());
    });

    const address = hub.server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${address.port}`;
    wsBaseUrl = `ws://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    if (hub) {
      await hub.close();
    }
    if (redis) {
      await redis.close();
    }
    if (testDb) {
      await testDb.close();
    }
  });

  beforeEach(async () => {
    await testDb.truncateAll();
  });

  it('creates all 11 durable tables and required unique/replay/recent-chat indexes on an empty DB', async () => {
    const tablesResult = await testDb.handle.db.execute<{ table_name: string }>(sql`
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
      ORDER BY table_name
    `);

    const tableNames = tablesResult.rows.map((r) => r.table_name);
    expect(tableNames).toEqual(
      expect.arrayContaining([
        'chat_messages',
        'commentary_jobs',
        'deliveries',
        'event_outbox',
        'highlights',
        'innings',
        'match_editions',
        'matches',
        'predictions',
        'sessions',
        'users',
      ]),
    );

    const indexesResult = await testDb.handle.db.execute<{ indexname: string }>(sql`
      SELECT indexname
      FROM pg_indexes
      WHERE schemaname = 'public'
    `);
    const indexNames = indexesResult.rows.map((r) => r.indexname);
    expect(indexNames).toEqual(
      expect.arrayContaining([
        'deliveries_match_seq_uidx',
        'predictions_user_match_edition_innings_over_uidx',
        'chat_messages_recent_idx',
        'commentary_jobs_match_seq_uidx',
        'event_outbox_dedupe_key_uidx',
      ]),
    );
  });

  it('enforces uniqueness on deliveries(match_id, seq) and predictions(user_id, match_id, edition, innings, over)', async () => {
    await seedDatabase(testDb.handle.db);
    const snapshot = buildInitialDemoSnapshot();

    await testDb.handle.db.insert(deliveries).values({
      matchId: DEMO_MATCH_ID,
      seq: 1,
      edition: 1,
      innings: 1,
      over: 1,
      ballInOver: 1,
      deliveryInOver: 1,
      legalBall: true,
      strikerId: 'ind-rohit',
      nonStrikerId: 'ind-jaiswal',
      bowlerId: 'aus-starc',
      runsBat: 1,
      runsExtra: 0,
      runsTotal: 1,
      extraType: 'none',
      isWicket: false,
      isBoundary: false,
      isFreeHit: false,
      outcomeCode: '1',
      commentaryText: 'Starc to Rohit, 1 run.',
      commentarySource: 'deterministic',
      snapshot,
    });

    await expect(
      testDb.handle.db.insert(deliveries).values({
        matchId: DEMO_MATCH_ID,
        seq: 1,
        edition: 1,
        innings: 1,
        over: 1,
        ballInOver: 2,
        deliveryInOver: 2,
        legalBall: true,
        strikerId: 'ind-jaiswal',
        nonStrikerId: 'ind-rohit',
        bowlerId: 'aus-starc',
        runsBat: 0,
        runsExtra: 0,
        runsTotal: 0,
        extraType: 'none',
        isWicket: false,
        isBoundary: false,
        isFreeHit: false,
        outcomeCode: '0',
        commentaryText: 'Duplicate seq test.',
        commentarySource: 'deterministic',
        snapshot,
      }),
    ).rejects.toThrow();

    const [createdUser] = await testDb.handle.db
      .insert(users)
      .values({
        email: 'fan@example.com',
        name: 'Test Fan',
        passwordHash: 'placeholder-hash-for-constraint-test',
        role: 'fan',
      })
      .returning();

    expect(createdUser).toBeDefined();

    await testDb.handle.db.insert(predictions).values({
      userId: createdUser!.id,
      matchId: DEMO_MATCH_ID,
      edition: 1,
      innings: 1,
      over: 1,
      bucket: '6-10',
    });

    await expect(
      testDb.handle.db.insert(predictions).values({
        userId: createdUser!.id,
        matchId: DEMO_MATCH_ID,
        edition: 1,
        innings: 1,
        over: 1,
        bucket: '11+',
      }),
    ).rejects.toThrow();
  });

  it('seeds the demo match idempotently twice with zero fake fan activity and preserves active seq', async () => {
    const first = await seedDatabase(testDb.handle.db);
    expect(first).toEqual({
      matchId: 'demo',
      createdMatch: true,
      createdEdition: true,
      createdInnings: true,
    });

    // Simulate live progress before running seed a second time
    await testDb.handle.db.update(matches).set({ lastSeq: 7 }).where(eq(matches.id, DEMO_MATCH_ID));

    const second = await seedDatabase(testDb.handle.db);
    expect(second).toEqual({
      matchId: 'demo',
      createdMatch: false,
      createdEdition: false,
      createdInnings: false,
    });

    const allMatches = await testDb.handle.db.select().from(matches);
    const allEditions = await testDb.handle.db.select().from(matchEditions);
    const allInnings = await testDb.handle.db.select().from(innings);
    const allUsers = await testDb.handle.db.select().from(users);
    const allChat = await testDb.handle.db.select().from(chatMessages);
    const allPredictions = await testDb.handle.db.select().from(predictions);

    expect(allMatches).toHaveLength(1);
    expect(allMatches[0]?.lastSeq).toBe(7);
    expect(allEditions).toHaveLength(1);
    expect(allInnings).toHaveLength(1);
    expect(allUsers).toHaveLength(0);
    expect(allChat).toHaveLength(0);
    expect(allPredictions).toHaveLength(0);
  });

  it('returns the exact health JSON at GET /api/health', async () => {
    const res = await request(hub.app).get('/api/health').expect(200);
    expect(res.body).toEqual({ status: 'ok' });
    expect(Object.keys(res.body)).toEqual(['status']);
    expect(HealthResponseSchema.parse(res.body)).toEqual({ status: 'ok' });
  });

  it('returns the seeded demo match at GET /api/matches and GET /api/matches/demo with server-computed nextPrediction', async () => {
    await seedDatabase(testDb.handle.db);

    const listRes = await request(hub.app).get('/api/matches').expect(200);
    const parsedList = MatchesListResponseSchema.parse(listRes.body);
    expect(parsedList.matches).toHaveLength(1);

    const demo = parsedList.matches[0]!;
    expect(demo.id).toBe('demo');
    expect(demo.title).toBe('India vs Australia');
    expect(demo.isSimulation).toBe(true);
    expect(demo.venue.name).toBe('Wankhede Stadium');
    expect(demo.teams.home.code).toBe('IND');
    expect(demo.teams.home.players).toHaveLength(11);
    expect(demo.teams.away.code).toBe('AUS');
    expect(demo.teams.away.players).toHaveLength(11);
    expect(demo.currentEdition).toBe(1);
    expect(demo.currentInnings).toBe(1);
    expect(demo.lastSeq).toBe(0);
    expect(demo.snapshot.score.oversDisplay).toBe('0.0');
    expect(demo.nextPrediction).toMatchObject({
      open: true,
      edition: 1,
      innings: 1,
      over: 1,
      buckets: ['0-5', '6-10', '11+'],
      closedReason: null,
    });

    const detailRes = await request(hub.app).get('/api/matches/demo').expect(200);
    expect(detailRes.body.match.id).toBe('demo');

    const missingRes = await request(hub.app).get('/api/matches/does-not-exist').expect(404);
    const parsedErr = ApiErrorResponseSchema.parse(missingRes.body);
    expect(parsedErr.error.code).toBe('NOT_FOUND');
  });

  it('accepts native WebSocket /ws?matchId=demo&since=0 on the same origin and validates errors', async () => {
    await seedDatabase(testDb.handle.db);

    // Valid connection + hello + ping/pong
    const ws = new WebSocket(`${wsBaseUrl}/ws?matchId=demo&since=0`, {
      headers: { Origin: baseUrl },
    });
    const hello = await waitForWsMessage(ws);
    expect(hello.type).toBe('hello');
    if (hello.type === 'hello') {
      expect(hello.matchId).toBe('demo');
      expect(hello.edition).toBe(1);
      expect(hello.lastSeq).toBe(0);
      expect(hello.since).toBe(0);
      expect(hello.nextPrediction.over).toBe(1);
    }

    const pongPromise = waitForWsMessage(ws);
    ws.send(JSON.stringify({ type: 'ping' }));
    const pong = await pongPromise;
    expect(pong.type).toBe('pong');

    ws.close();
    await waitForWsClose(ws);

    // Unknown matchId returns error + 4004
    const missingWs = new WebSocket(`${wsBaseUrl}/ws?matchId=unknown&since=0`);
    const missingErrPromise = waitForWsMessage(missingWs);
    const missingClosePromise = waitForWsClose(missingWs);
    const missingErr = await missingErrPromise;
    const missingClose = await missingClosePromise;
    expect(missingErr.type).toBe('error');
    expect(missingClose.code).toBe(WS_CLOSE_CODES.MATCH_NOT_FOUND);

    // Invalid since returns error + 4000
    const badSinceWs = new WebSocket(`${wsBaseUrl}/ws?matchId=demo&since=-5`);
    const badSinceErrPromise = waitForWsMessage(badSinceWs);
    const badSinceClosePromise = waitForWsClose(badSinceWs);
    const badSinceErr = await badSinceErrPromise;
    const badSinceClose = await badSinceClosePromise;
    expect(badSinceErr.type).toBe('error');
    expect(badSinceClose.code).toBe(WS_CLOSE_CODES.INVALID_PARAMS);

    // Disallowed Origin rejected with 403 at HTTP upgrade
    const forbiddenStatus = await new Promise<number>((resolve, reject) => {
      const badOriginWs = new WebSocket(`${wsBaseUrl}/ws?matchId=demo&since=0`, {
        headers: { Origin: 'https://evil.example.com' },
      });
      badOriginWs.once('unexpected-response', (_req, res) => {
        resolve(res.statusCode ?? 0);
      });
      badOriginWs.once('open', () => {
        badOriginWs.close();
        reject(new Error('Expected disallowed origin to be rejected'));
      });
    });
    expect(forbiddenStatus).toBe(403);
  });

  it('runs the standalone simulator worker tick independently against Postgres', async () => {
    await seedDatabase(testDb.handle.db);
    const logger = createLogger('test-sim', 'silent');
    const worker = new SimulatorWorker({
      db: testDb.handle.db,
      redis,
      logger,
      matchId: 'demo',
      intervalMs: 2400,
      heartbeatMs: 5000,
    });

    const report = await worker.tick();
    expect(report).toMatchObject({
      matchFound: true,
      advanced: true,
      matchId: 'demo',
      edition: 1,
      innings: 1,
      lastSeq: 1,
      phaseStatus: 'active',
    });
  });
});
