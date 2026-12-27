import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import {
  classifyRunsBucket,
  scorePredictionBucket,
  WsServerEventSchema,
  type PredictionBucket,
  type WsLeaderboardEvent,
} from '@krikbuzz/shared';
import { createHubApp } from './app.js';
import { loadEnv } from './config/env.js';
import { DEMO_MATCH_ID } from './db/demoFixture.js';
import { seedDatabase } from './db/seed.js';
import { createLogger } from './lib/logger.js';
import { createRedisHandle, type RedisHandle } from './lib/redis.js';
import { signupFan } from './services/authService.js';
import { advanceMatchDelivery } from './services/deliveryService.js';
import { settleOverPredictionsTx } from './services/predictionService.js';
import { setupIsolatedTestDb, type IsolatedTestDb } from './test/testDb.js';

let testDb: IsolatedTestDb;
let redis: RedisHandle;
let hub: ReturnType<typeof createHubApp>;
let baseUrl: string;
let wsBaseUrl: string;

const env = loadEnv({
  NODE_ENV: 'test',
  LOG_LEVEL: 'silent',
  SIMULATOR_INTERVAL_MS: '2400',
});
const logger = createLogger('phase06-test', 'silent');

async function postJson<T>(
  urlPath: string,
  body: unknown,
  token?: string,
): Promise<{ status: number; data: T }> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  return { status: res.status, data: (await res.json()) as T };
}

async function getJson<T>(urlPath: string, token?: string): Promise<{ status: number; data: T }> {
  const headers: Record<string, string> = {};
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const res = await fetch(`${baseUrl}${urlPath}`, { headers });
  return { status: res.status, data: (await res.json()) as T };
}

async function openWsClient(since = 0): Promise<{
  ws: WebSocket;
  leaderboardEvents: WsLeaderboardEvent[];
  waitForLeaderboard: (
    predicate: (e: WsLeaderboardEvent) => boolean,
    timeoutMs?: number,
  ) => Promise<WsLeaderboardEvent>;
}> {
  const ws = new WebSocket(`${wsBaseUrl}/ws?matchId=${DEMO_MATCH_ID}&since=${since}`);
  const leaderboardEvents: WsLeaderboardEvent[] = [];
  const waiters: Array<{
    predicate: (e: WsLeaderboardEvent) => boolean;
    resolve: (e: WsLeaderboardEvent) => void;
  }> = [];

  await new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', (err) => reject(err));
  });

  ws.on('message', (raw) => {
    const parsed = WsServerEventSchema.safeParse(JSON.parse(raw.toString('utf8')));
    if (parsed.success && parsed.data.type === 'leaderboard') {
      leaderboardEvents.push(parsed.data);
      for (let i = waiters.length - 1; i >= 0; i -= 1) {
        if (waiters[i]!.predicate(parsed.data)) {
          const [matched] = waiters.splice(i, 1);
          matched!.resolve(parsed.data);
        }
      }
    }
  });

  return {
    ws,
    leaderboardEvents,
    waitForLeaderboard: (predicate, timeoutMs = 5000) => {
      const existing = leaderboardEvents.find(predicate);
      if (existing) {
        return Promise.resolve(existing);
      }
      return new Promise<WsLeaderboardEvent>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error('Timed out waiting for leaderboard WS event')),
          timeoutMs,
        );
        waiters.push({
          predicate,
          resolve: (ev) => {
            clearTimeout(timer);
            resolve(ev);
          },
        });
      });
    },
  };
}

describe('Phase 06 · Predict and compete: serialization, scoring, settlement, voiding & live standings', () => {
  beforeAll(async () => {
    testDb = await setupIsolatedTestDb();
    redis = createRedisHandle(env.REDIS_URL, logger);
    hub = createHubApp({
      db: testDb.handle.db,
      redis,
      env,
      logger,
      rateLimitNamespace: `phase06-rl-${crypto.randomBytes(4).toString('hex')}`,
      eventBusNamespace: `phase06-bus-${crypto.randomBytes(4).toString('hex')}`,
    });
    await hub.ready;
    await new Promise<void>((resolve) => hub.server.listen(0, '127.0.0.1', () => resolve()));
    const port = (hub.server.address() as AddressInfo).port;
    baseUrl = `http://127.0.0.1:${port}`;
    wsBaseUrl = `ws://127.0.0.1:${port}`;
  });

  beforeEach(async () => {
    await testDb.truncateAll();
    await seedDatabase(testDb.handle.db);
  });

  afterAll(async () => {
    await hub?.close();
    await redis?.close();
    await testDb?.close();
  });

  it('classifies boundary runs 5, 6, 10, 11 and scores all 9 bucket combinations accurately', () => {
    expect(classifyRunsBucket(0)).toBe('0-5');
    expect(classifyRunsBucket(5)).toBe('0-5');
    expect(classifyRunsBucket(6)).toBe('6-10');
    expect(classifyRunsBucket(10)).toBe('6-10');
    expect(classifyRunsBucket(11)).toBe('11+');

    const matrix: Array<[PredictionBucket, PredictionBucket, number]> = [
      ['0-5', '0-5', 10],
      ['0-5', '6-10', 3],
      ['0-5', '11+', 0],
      ['6-10', '0-5', 3],
      ['6-10', '6-10', 10],
      ['6-10', '11+', 3],
      ['11+', '0-5', 0],
      ['11+', '6-10', 3],
      ['11+', '11+', 10],
    ];

    for (const [predicted, actual, expectedPoints] of matrix) {
      expect(scorePredictionBucket(predicted, actual)).toBe(expectedPoints);
    }
  });

  it('handles simultaneous double POSTs, first-ball wide locking, late/distant overs, and stale edition guard', async () => {
    const fanA = await signupFan(
      testDb.handle.db,
      { email: 'fana@example.com', password: 'Password123!', name: 'Fan Alpha' },
      env.SESSION_TTL_SECONDS,
    );
    const fanB = await signupFan(
      testDb.handle.db,
      { email: 'fanb@example.com', password: 'Password123!', name: 'Fan Beta' },
      env.SESSION_TTL_SECONDS,
    );

    // Simultaneous double POST for Over 1 by Fan A: exactly one 201 and one 409 duplicate
    const [r1, r2] = await Promise.all([
      postJson(
        '/api/matches/demo/predictions',
        { innings: 1, over: 1, bucket: '6-10' },
        fanA.token,
      ),
      postJson(
        '/api/matches/demo/predictions',
        { innings: 1, over: 1, bucket: '6-10' },
        fanA.token,
      ),
    ]);
    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([201, 409]);

    // Distant over (over 3 while over 1 is open) rejected with 409
    const distant = await postJson(
      '/api/matches/demo/predictions',
      { innings: 1, over: 3, bucket: '0-5' },
      fanB.token,
    );
    expect(distant.status).toBe(409);

    // Stale edition guard rejected with 409
    const staleEdition = await postJson(
      '/api/matches/demo/predictions',
      { innings: 1, over: 1, bucket: '0-5', edition: 99 },
      fanB.token,
    );
    expect(staleEdition.status).toBe(409);

    // First delivery of Over 1 is a WIDE (extra, 0 legal balls) -> must immediately close Over 1!
    await advanceMatchDelivery(testDb.handle.db, {
      matchId: DEMO_MATCH_ID,
      intervalMs: 2400,
      respectDueTime: false,
      overrideOutcome: { runsBat: 0, runsExtra: 1, extraType: 'wide', isWicket: false },
    });

    const lateAfterWide = await postJson(
      '/api/matches/demo/predictions',
      { innings: 1, over: 1, bucket: '0-5' },
      fanB.token,
    );
    expect(lateAfterWide.status).toBe(409);

    // Over 2 is now open for Fan B
    const openOver2 = await postJson(
      '/api/matches/demo/predictions',
      { innings: 1, over: 2, bucket: '11+' },
      fanB.token,
    );
    expect(openOver2.status).toBe(201);
  });

  it('serializes concurrent first-ball delivery and prediction POST cleanly without inconsistent state', async () => {
    const fan = await signupFan(
      testDb.handle.db,
      { email: 'race@example.com', password: 'Password123!', name: 'Race Tester' },
      env.SESSION_TTL_SECONDS,
    );

    const [predResult, deliveryResult] = await Promise.all([
      postJson('/api/matches/demo/predictions', { innings: 1, over: 1, bucket: '0-5' }, fan.token),
      advanceMatchDelivery(testDb.handle.db, {
        matchId: DEMO_MATCH_ID,
        intervalMs: 2400,
        respectDueTime: false,
        overrideOutcome: { runsBat: 1, runsExtra: 0, extraType: 'none', isWicket: false },
      }),
    ]);

    expect(deliveryResult.status).toBe('advanced');
    // Either prediction won the lock before ball 1 (201) OR ball 1 won the lock and closed over 1 (409)
    expect([201, 409]).toContain(predResult.status);
  });

  it('settles over including extras, prevents duplicate settlement, voids incomplete overs, and broadcasts identical standings to 2 WS clients', async () => {
    const admin = await signupFan(
      testDb.handle.db,
      { email: 'admin6@example.com', password: 'Password123!', name: 'Admin Six' },
      env.SESSION_TTL_SECONDS,
    );
    // Promote admin6 directly in isolated test DB
    await testDb.handle.pool.query(`UPDATE users SET role = 'admin' WHERE id = $1`, [
      admin.user.id,
    ]);

    const fanExact = await signupFan(
      testDb.handle.db,
      { email: 'exact@example.com', password: 'Password123!', name: 'Aarav Exact' },
      env.SESSION_TTL_SECONDS,
    );
    const fanAdj = await signupFan(
      testDb.handle.db,
      { email: 'adj@example.com', password: 'Password123!', name: 'Bhavna Adjacent' },
      env.SESSION_TTL_SECONDS,
    );
    const fanMiss = await signupFan(
      testDb.handle.db,
      { email: 'miss@example.com', password: 'Password123!', name: 'Chetan Miss' },
      env.SESSION_TTL_SECONDS,
    );

    // All three pick for Over 1 before ball 1
    expect(
      (
        await postJson(
          '/api/matches/demo/predictions',
          { innings: 1, over: 1, bucket: '11+' },
          fanExact.token,
        )
      ).status,
    ).toBe(201);
    expect(
      (
        await postJson(
          '/api/matches/demo/predictions',
          { innings: 1, over: 1, bucket: '6-10' },
          fanAdj.token,
        )
      ).status,
    ).toBe(201);
    expect(
      (
        await postJson(
          '/api/matches/demo/predictions',
          { innings: 1, over: 1, bucket: '0-5' },
          fanMiss.token,
        )
      ).status,
    ).toBe(201);

    const client1 = await openWsClient(0);
    const client2 = await openWsClient(0);

    try {
      // Bowl Over 1 via admin /simulate: 1 wide + 6 legal balls totaling 11 runs (1 wide + 4 + 2 + 1 + 1 + 2 + 0 = 11 -> '11+')
      const over1Deliveries = [
        { runsBat: 0, runsExtra: 1, extraType: 'wide', isWicket: false },
        { runsBat: 4, runsExtra: 0, extraType: 'none', isWicket: false },
        { runsBat: 2, runsExtra: 0, extraType: 'none', isWicket: false },
        { runsBat: 1, runsExtra: 0, extraType: 'none', isWicket: false },
        { runsBat: 1, runsExtra: 0, extraType: 'none', isWicket: false },
        { runsBat: 2, runsExtra: 0, extraType: 'none', isWicket: false },
        { runsBat: 0, runsExtra: 0, extraType: 'none', isWicket: false },
      ];

      for (const outcome of over1Deliveries) {
        const res = await postJson('/api/matches/demo/simulate', { outcome }, admin.token);
        expect(res.status).toBe(200);
      }

      // Both WS clients receive the live leaderboard broadcast without refresh!
      const [lb1, lb2] = await Promise.all([
        client1.waitForLeaderboard((e) => e.settledOver === 1),
        client2.waitForLeaderboard((e) => e.settledOver === 1),
      ]);

      expect(lb1.entries).toEqual(lb2.entries);
      expect(lb1.entries).toHaveLength(3);
      expect(lb1.entries[0]).toMatchObject({
        name: 'Aarav Exact',
        points: 10,
        exactHits: 1,
        rank: 1,
      });
      expect(lb1.entries[1]).toMatchObject({
        name: 'Bhavna Adjacent',
        points: 3,
        exactHits: 0,
        rank: 2,
      });
      expect(lb1.entries[2]).toMatchObject({
        name: 'Chetan Miss',
        points: 0,
        exactHits: 0,
        rank: 3,
      });

      // Duplicate settlement call must be 100% idempotent (0 rows updated)
      const dupOutcome = await testDb.handle.db.transaction((tx) =>
        settleOverPredictionsTx(tx, {
          matchId: DEMO_MATCH_ID,
          edition: 1,
          innings: 1,
          over: 1,
          actualRuns: 11,
          legalBallsInOver: 6,
          completedNaturally: true,
          finalSeq: 7,
        }),
      );
      expect(dupOutcome.settledCount).toBe(0);

      // Verify GET /api/matches/demo/predictions/me shows settled result + points
      const myPreds = await getJson<{
        predictions: Array<{
          over: number;
          status: string;
          actualRuns: number;
          pointsAwarded: number;
        }>;
      }>('/api/matches/demo/predictions/me', fanExact.token);
      expect(myPreds.status).toBe(200);
      expect(myPreds.data.predictions[0]).toMatchObject({
        over: 1,
        status: 'settled',
        actualRuns: 11,
        pointsAwarded: 10,
      });

      // Now place a prediction on Over 2, then take 10 wickets mid-over to end Innings 1 early -> Over 2 must be VOIDED!
      expect(
        (
          await postJson(
            '/api/matches/demo/predictions',
            { innings: 1, over: 2, bucket: '0-5' },
            fanExact.token,
          )
        ).status,
      ).toBe(201);

      // Take 10 wickets on 5 legal balls of Over 2? Wait: 10 wickets need 10 balls (6 in Over 2 + 4 in Over 3),
      // so let's place a pick on Over 3 once Over 2 starts and bowl 4 wickets in Over 3 -> Over 3 is incomplete and VOIDED!
      for (let i = 0; i < 6; i++) {
        await advanceMatchDelivery(testDb.handle.db, {
          matchId: DEMO_MATCH_ID,
          intervalMs: 2400,
          respectDueTime: false,
          overrideOutcome: {
            runsBat: 0,
            runsExtra: 0,
            extraType: 'none',
            isWicket: true,
            wicketType: 'bowled',
          },
        });
      }

      // Over 3 is open (6 wickets down); Fan Exact predicts Over 3
      expect(
        (
          await postJson(
            '/api/matches/demo/predictions',
            { innings: 1, over: 3, bucket: '0-5' },
            fanExact.token,
          )
        ).status,
      ).toBe(201);

      // 4 more wickets end Innings 1 mid-Over 3 (only 4 legal balls bowled in Over 3 -> incomplete over -> VOID!)
      for (let i = 0; i < 4; i++) {
        await advanceMatchDelivery(testDb.handle.db, {
          matchId: DEMO_MATCH_ID,
          intervalMs: 2400,
          respectDueTime: false,
          overrideOutcome: {
            runsBat: 0,
            runsExtra: 0,
            extraType: 'none',
            isWicket: true,
            wicketType: 'bowled',
          },
        });
      }

      const afterVoid = await getJson<{
        predictions: Array<{ over: number; status: string; pointsAwarded: number }>;
      }>('/api/matches/demo/predictions/me', fanExact.token);
      const over3Pred = afterVoid.data.predictions.find((p) => p.over === 3);
      expect(over3Pred).toMatchObject({ over: 3, status: 'void', pointsAwarded: 0 });
    } finally {
      client1.ws.close();
      client2.ws.close();
    }
  });
});
