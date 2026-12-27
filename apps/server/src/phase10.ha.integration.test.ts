import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { WsServerEventSchema, type WsBallEvent, type WsChatEvent } from '@krikbuzz/shared';
import { createHubApp } from './app.js';
import { loadEnv } from './config/env.js';
import { DEMO_MATCH_ID } from './db/demoFixture.js';
import { seedDatabase } from './db/seed.js';
import { createLogger } from './lib/logger.js';
import { createRedisHandle, type RedisHandle } from './lib/redis.js';
import { signupFan } from './services/authService.js';
import { advanceMatchDelivery, dispatchCommittedBallEvent } from './services/deliveryService.js';
import { setupIsolatedTestDb, type IsolatedTestDb } from './test/testDb.js';
import { reconcileHubWithDatabase } from './worker/outboxDispatcher.js';

let testDb: IsolatedTestDb;
let redis: RedisHandle;

const env = loadEnv({ NODE_ENV: 'test', LOG_LEVEL: 'silent' });
const logger = createLogger('phase10-test', 'silent');

interface PinClient {
  ws: WebSocket;
  seqs: number[];
  chats: WsChatEvent[];
  close: () => void;
}

async function connectClient(wsUrl: string): Promise<PinClient> {
  const ws = new WebSocket(wsUrl);
  const seqs: number[] = [];
  const chats: WsChatEvent[] = [];

  await new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', (err) => reject(err));
  });

  ws.on('message', (raw) => {
    const parsed = WsServerEventSchema.safeParse(JSON.parse(raw.toString('utf8')));
    if (!parsed.success) return;
    if (parsed.data.type === 'ball') {
      seqs.push((parsed.data as WsBallEvent).seq);
    } else if (parsed.data.type === 'chat') {
      chats.push(parsed.data);
    }
  });

  return { ws, seqs, chats, close: () => ws.close() };
}

async function waitUntil(pred: () => boolean, timeoutMs = 5000, msg = 'Timed out'): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (pred()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(msg);
}

describe('Phase 10 · Two-instance HA fan-out, cross-replica writes, failover & Redis-drop reconciliation', () => {
  beforeAll(async () => {
    testDb = await setupIsolatedTestDb();
    redis = createRedisHandle(env.REDIS_URL, logger);
  });

  beforeEach(async () => {
    await testDb.truncateAll();
    await seedDatabase(testDb.handle.db);
  });

  afterAll(async () => {
    await redis?.close();
    await testDb?.close();
  });

  it('fans out identical ordered balls to 25 clients on hub-1 and 25 on hub-2, shares chat/predictions across replicas, survives hub-1 crash, and reconciles a missed last event', async () => {
    const ns = `phase10-ha-${crypto.randomBytes(4).toString('hex')}`;
    const rlNs = `phase10-rl-${crypto.randomBytes(4).toString('hex')}`;

    const hub1 = createHubApp({
      db: testDb.handle.db,
      redis,
      env,
      logger,
      rateLimitNamespace: rlNs,
      eventBusNamespace: ns,
    });
    const hub2 = createHubApp({
      db: testDb.handle.db,
      redis,
      env,
      logger,
      rateLimitNamespace: rlNs,
      eventBusNamespace: ns,
    });

    await Promise.all([hub1.ready, hub2.ready]);
    await Promise.all([
      new Promise<void>((r) => hub1.server.listen(0, '127.0.0.1', () => r())),
      new Promise<void>((r) => hub2.server.listen(0, '127.0.0.1', () => r())),
    ]);

    const port1 = (hub1.server.address() as AddressInfo).port;
    const port2 = (hub2.server.address() as AddressInfo).port;
    const base1 = `http://127.0.0.1:${port1}`;
    const base2 = `http://127.0.0.1:${port2}`;

    const clients1 = await Promise.all(
      Array.from({ length: 25 }, () =>
        connectClient(`ws://127.0.0.1:${port1}/ws?matchId=${DEMO_MATCH_ID}&since=0`),
      ),
    );
    const clients2 = await Promise.all(
      Array.from({ length: 25 }, () =>
        connectClient(`ws://127.0.0.1:${port2}/ws?matchId=${DEMO_MATCH_ID}&since=0`),
      ),
    );

    let failoverClient: PinClient | null = null;
    try {
      // 1. Advance 4 balls published through Redis -> all 50 clients across BOTH hubs receive [1,2,3,4]
      for (let i = 1; i <= 4; i++) {
        const res = await advanceMatchDelivery(testDb.handle.db, {
          matchId: DEMO_MATCH_ID,
          intervalMs: 2400,
          respectDueTime: false,
          overrideOutcome: { runsBat: 1, runsExtra: 0, extraType: 'none', isWicket: false },
        });
        if (res.status === 'advanced') {
          await dispatchCommittedBallEvent({
            db: testDb.handle.db,
            event: res.wsBallEvent,
            publisher: hub1.publisher,
            localBroadcast: (m, e) => hub1.wsHub.broadcast(m, e),
          });
        }
      }

      await waitUntil(
        () => [...clients1, ...clients2].every((c) => c.seqs.length === 4),
        6000,
        'Not all 50 clients received 4 balls across hub-1 and hub-2',
      );
      for (const c of [...clients1, ...clients2]) {
        expect(c.seqs).toEqual([1, 2, 3, 4]);
      }

      // 2. Submit chat & prediction on hub-1 -> verify visible on hub-2!
      const fan = await signupFan(
        testDb.handle.db,
        { email: 'ha-fan@example.com', password: 'Password123!', name: 'HA Fan' },
        env.SESSION_TTL_SECONDS,
      );

      const chatRes = await fetch(`${base1}/api/matches/demo/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fan.token}` },
        body: JSON.stringify({ text: 'Cross-replica cheer!' }),
      });
      expect(chatRes.status).toBe(201);

      await waitUntil(
        () => clients2[0]!.chats.some((m) => m.message.text === 'Cross-replica cheer!'),
        4000,
        'hub-2 client did not receive cross-replica chat from hub-1',
      );

      const predRes = await fetch(`${base1}/api/matches/demo/predictions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fan.token}` },
        body: JSON.stringify({ innings: 1, over: 2, bucket: '6-10' }),
      });
      expect(predRes.status).toBe(201);

      // Verify hub-2 sees the prediction via shared Postgres
      const myPredsOnHub2 = await fetch(`${base2}/api/matches/demo/predictions/me`, {
        headers: { Authorization: `Bearer ${fan.token}` },
      });
      expect(myPredsOnHub2.status).toBe(200);
      const myPredsBody = (await myPredsOnHub2.json()) as { predictions: Array<{ over: number }> };
      expect(myPredsBody.predictions.some((p) => p.over === 2)).toBe(true);

      // 3. Kill hub-1 mid-over, commit ball #5, reconnect displaced client to surviving hub-2 from since=4
      await hub1.close();
      const res5 = await advanceMatchDelivery(testDb.handle.db, {
        matchId: DEMO_MATCH_ID,
        intervalMs: 2400,
        respectDueTime: false,
        overrideOutcome: { runsBat: 4, runsExtra: 0, extraType: 'none', isWicket: false },
      });
      if (res5.status === 'advanced') {
        await dispatchCommittedBallEvent({
          db: testDb.handle.db,
          event: res5.wsBallEvent,
          publisher: hub2.publisher,
          localBroadcast: (m, e) => hub2.wsHub.broadcast(m, e),
        });
      }

      failoverClient = await connectClient(
        `ws://127.0.0.1:${port2}/ws?matchId=${DEMO_MATCH_ID}&since=4`,
      );
      await waitUntil(() => failoverClient!.seqs.includes(5), 4000, 'Failover client missed seq 5');
      expect(failoverClient.seqs).toEqual([5]);

      // 4. Simulate a Redis pub/sub drop on the FINAL ball (seq #6 committed to DB, NEVER published to Redis)
      //    and verify reconcileHubWithDatabase() delivers seq #6 to hub-2 clients!
      await advanceMatchDelivery(testDb.handle.db, {
        matchId: DEMO_MATCH_ID,
        intervalMs: 2400,
        respectDueTime: false,
        overrideOutcome: { runsBat: 6, runsExtra: 0, extraType: 'none', isWicket: false },
      });

      const cursorMap = new Map<string, number>([[DEMO_MATCH_ID, 5]]);
      const reconciled = await reconcileHubWithDatabase({
        db: testDb.handle.db,
        wsHub: hub2.wsHub,
        lastBroadcastSeqByMatch: cursorMap,
      });
      expect(reconciled).toBe(1);

      await waitUntil(
        () => failoverClient!.seqs.includes(6),
        4000,
        'Reconciled seq 6 not delivered',
      );
      expect(failoverClient.seqs).toEqual([5, 6]);
    } finally {
      failoverClient?.close();
      for (const c of [...clients1, ...clients2]) c.close();
      await hub1.close().catch(() => undefined);
      await hub2.close().catch(() => undefined);
    }
  });
});
