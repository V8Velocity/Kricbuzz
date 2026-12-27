import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import {
  BallsResponseSchema,
  WS_CLOSE_CODES,
  WsServerEventSchema,
  type WsBallEvent,
  type WsServerEvent,
} from '@krikbuzz/shared';
import { createHubApp, type RunningHubApp } from './app.js';
import { loadEnv } from './config/env.js';
import { DEMO_MATCH_ID } from './db/demoFixture.js';
import { seedDatabase } from './db/seed.js';
import type { DeliveryInput } from './engine/cricketReducer.js';
import { createLogger } from './lib/logger.js';
import { createRedisHandle, type RedisHandle } from './lib/redis.js';
import { advanceMatchDelivery, dispatchCommittedBallEvent } from './services/deliveryService.js';
import { setupIsolatedTestDb, type IsolatedTestDb } from './test/testDb.js';

interface CollectedClient {
  id: string;
  ws: WebSocket;
  balls: WsBallEvent[];
  nonBalls: WsServerEvent[];
  latenciesMs: number[];
  closeCode: number | null;
}

function connectCollector(
  wsUrl: string,
  id: string,
  recordLiveLatencySinceSeq?: number,
): Promise<CollectedClient> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const client: CollectedClient = {
      id,
      ws,
      balls: [],
      nonBalls: [],
      latenciesMs: [],
      closeCode: null,
    };

    const timer = setTimeout(() => reject(new Error(`Timed out connecting ${id}`)), 5000);

    ws.on('message', (raw) => {
      const receivedAt = Date.now();
      const parsed = WsServerEventSchema.parse(JSON.parse(raw.toString()));
      if (parsed.type === 'ball') {
        client.balls.push(parsed);
        if (recordLiveLatencySinceSeq !== undefined && parsed.seq > recordLiveLatencySinceSeq) {
          const emitMs = Date.parse(parsed.serverTime);
          client.latenciesMs.push(Math.max(0, receivedAt - emitMs));
        }
      } else {
        client.nonBalls.push(parsed);
      }
    });

    ws.on('close', (code) => {
      client.closeCode = code;
    });

    ws.once('open', () => {
      clearTimeout(timer);
      resolve(client);
    });
    ws.once('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

async function waitForCondition(
  predicate: () => boolean,
  timeoutMs: number = 8000,
  label: string = 'condition',
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

describe('Phase 04 · Native WebSocket hub, replay-race buffering, gap repair, backpressure & 50-client fan-out', () => {
  let testDb: IsolatedTestDb;
  let redis: RedisHandle;

  beforeAll(async () => {
    const env = loadEnv({ NODE_ENV: 'test', LOG_LEVEL: 'silent' });
    const logger = createLogger('test-phase04', 'silent');
    testDb = await setupIsolatedTestDb();
    redis = createRedisHandle(env.REDIS_URL, logger);
  });

  afterAll(async () => {
    if (redis) {
      await redis.close();
    }
    if (testDb) {
      await testDb.close();
    }
  });

  beforeEach(async () => {
    await testDb.truncateAll();
    await seedDatabase(testDb.handle.db);
  });

  async function commitAndBroadcast(
    hub: RunningHubApp,
    overrideOutcome?: DeliveryInput,
  ): Promise<WsBallEvent> {
    const res = await advanceMatchDelivery(testDb.handle.db, {
      matchId: DEMO_MATCH_ID,
      intervalMs: 2400,
      respectDueTime: false,
      overrideOutcome,
    });
    if (res.status !== 'advanced') {
      throw new Error(`Expected delivery to advance, got ${res.status}`);
    }
    await dispatchCommittedBallEvent({
      db: testDb.handle.db,
      event: res.wsBallEvent,
      publisher: hub.publisher,
      localBroadcast: (matchId, ev) => hub.wsHub.broadcast(matchId, ev),
    });
    return res.wsBallEvent;
  }

  it('closes the replay race explicitly when live balls commit during the (since, H] DB query', async () => {
    const env = loadEnv({ NODE_ENV: 'test', LOG_LEVEL: 'silent' });
    const logger = createLogger('test-p4-race', 'silent');
    let forcedDuringReplay = false;

    const hub = createHubApp({
      db: testDb.handle.db,
      redis,
      env,
      logger,
      serveStaticWeb: false,
      eventBusNamespace: `p4-race-${crypto.randomBytes(4).toString('hex')}`,
      wsHubOptions: {
        replayBatchSize: 2,
        onBeforeReplayQuery: async ({ highWaterSeq }) => {
          if (!forcedDuringReplay && highWaterSeq === 5) {
            forcedDuringReplay = true;
            // Force seq 6 and seq 7 RIGHT IN THE MIDDLE of the (0, 5] DB replay query!
            await commitAndBroadcast(hub);
            await commitAndBroadcast(hub);
          }
        },
      },
    });
    await hub.ready;
    await new Promise<void>((resolve) => hub.server.listen(0, '127.0.0.1', () => resolve()));

    try {
      const port = (hub.server.address() as AddressInfo).port;
      // Seed seq 1..5 before client connects
      for (let i = 0; i < 5; i++) {
        await commitAndBroadcast(hub);
      }

      const client = await connectCollector(
        `ws://127.0.0.1:${port}/ws?matchId=demo&since=0`,
        'race-client',
      );
      await waitForCondition(() => client.balls.length >= 7, 5000, 'replay + buffered seq 1..7');

      // Commit live seq 8 after switching to live mode
      await commitAndBroadcast(hub);
      await waitForCondition(() => client.balls.length >= 8, 5000, 'live seq 8');

      expect(forcedDuringReplay).toBe(true);
      expect(client.balls.map((b) => b.seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
      client.ws.close();
    } finally {
      await hub.close();
    }
  });

  it('replays in bounded batches and automatically repairs live seq gaps from PostgreSQL', async () => {
    const env = loadEnv({ NODE_ENV: 'test', LOG_LEVEL: 'silent' });
    const logger = createLogger('test-p4-gap', 'silent');
    const hub = createHubApp({
      db: testDb.handle.db,
      redis,
      env,
      logger,
      serveStaticWeb: false,
      enableRedisSubscriber: false,
      wsHubOptions: {
        replayBatchSize: 3,
      },
    });
    await new Promise<void>((resolve) => hub.server.listen(0, '127.0.0.1', () => resolve()));

    try {
      const port = (hub.server.address() as AddressInfo).port;
      for (let i = 0; i < 8; i++) {
        await commitAndBroadcast(hub);
      }

      const client = await connectCollector(
        `ws://127.0.0.1:${port}/ws?matchId=demo&since=0`,
        'gap-client',
      );
      await waitForCondition(() => client.balls.length === 8, 5000, '8 replayed balls');

      // Commit seq 9 and seq 10 in DB, but simulate a dropped pub/sub publish for seq 9!
      const b9 = await advanceMatchDelivery(testDb.handle.db, {
        matchId: DEMO_MATCH_ID,
        intervalMs: 2400,
        respectDueTime: false,
      });
      const b10 = await advanceMatchDelivery(testDb.handle.db, {
        matchId: DEMO_MATCH_ID,
        intervalMs: 2400,
        respectDueTime: false,
      });
      expect(b9.status).toBe('advanced');
      expect(b10.status).toBe('advanced');

      // Broadcast ONLY seq 10 live -> hub must repair seq 9 from PostgreSQL before sending seq 10!
      if (b10.status === 'advanced') {
        hub.wsHub.broadcast(DEMO_MATCH_ID, b10.wsBallEvent);
      }

      await waitForCondition(
        () => client.balls.length === 10,
        5000,
        'repaired seq 9 + live seq 10',
      );
      expect(client.balls.map((b) => b.seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
      expect(hub.wsHub.getMetrics().gapRepairs).toBeGreaterThanOrEqual(1);
      client.ws.close();
    } finally {
      await hub.close();
    }
  });

  it('bounds slow-consumer queues, closes with retryable 4008 (never skipping), and allows clean resume', async () => {
    const env = loadEnv({ NODE_ENV: 'test', LOG_LEVEL: 'silent' });
    const logger = createLogger('test-p4-slow', 'silent');
    let releaseReplay!: () => void;
    const replayGate = new Promise<void>((resolve) => {
      releaseReplay = resolve;
    });
    let enteredReplay = false;

    const hub = createHubApp({
      db: testDb.handle.db,
      redis,
      env,
      logger,
      serveStaticWeb: false,
      enableRedisSubscriber: false,
      wsHubOptions: {
        maxBufferEvents: 2,
        onBeforeReplayQuery: async () => {
          if (!enteredReplay) {
            enteredReplay = true;
            await replayGate;
          }
        },
      },
    });
    await new Promise<void>((resolve) => hub.server.listen(0, '127.0.0.1', () => resolve()));

    try {
      const port = (hub.server.address() as AddressInfo).port;
      const slowClient = await connectCollector(
        `ws://127.0.0.1:${port}/ws?matchId=demo&since=0`,
        'slow-client',
      );
      await waitForCondition(() => enteredReplay, 3000, 'enter replay buffer');

      // Flood 4 balls while slowClient is paused in buffering mode (maxBufferEvents=2 -> closes with 4008!)
      for (let i = 0; i < 4; i++) {
        await commitAndBroadcast(hub);
      }
      releaseReplay();

      await waitForCondition(() => slowClient.closeCode !== null, 5000, 'slow client close');
      expect(slowClient.closeCode).toBe(WS_CLOSE_CODES.SLOW_CONSUMER_RETRY);
      expect(hub.wsHub.getMetrics().slowConsumerCloses).toBeGreaterThanOrEqual(1);

      // Client reconnects cleanly from since=0 and catches up every ball with zero skips!
      const resumed = await connectCollector(
        `ws://127.0.0.1:${port}/ws?matchId=demo&since=0`,
        'resumed-client',
      );
      await waitForCondition(() => resumed.balls.length === 4, 5000, 'resumed catch-up');
      expect(resumed.balls.map((b) => b.seq)).toEqual([1, 2, 3, 4]);
      resumed.ws.close();
    } finally {
      await hub.close();
    }
  });

  it('broadcasts distinct non-ball event types (commentary, chat, leaderboard, summary) outside the delivery cursor', async () => {
    const env = loadEnv({ NODE_ENV: 'test', LOG_LEVEL: 'silent' });
    const logger = createLogger('test-p4-events', 'silent');
    const hub = createHubApp({
      db: testDb.handle.db,
      redis,
      env,
      logger,
      serveStaticWeb: false,
      enableRedisSubscriber: false,
    });
    await new Promise<void>((resolve) => hub.server.listen(0, '127.0.0.1', () => resolve()));

    try {
      const port = (hub.server.address() as AddressInfo).port;
      await commitAndBroadcast(hub); // seq 1

      const client = await connectCollector(
        `ws://127.0.0.1:${port}/ws?matchId=demo&since=0`,
        'events-client',
      );
      await waitForCondition(() => client.balls.length === 1, 5000, 'initial ball 1');

      const nowIso = new Date().toISOString();
      hub.wsHub.broadcast(DEMO_MATCH_ID, {
        type: 'commentary',
        matchId: DEMO_MATCH_ID,
        seq: 1,
        text: 'AI patched line for ball 1.',
        source: 'ai',
        serverTime: nowIso,
      });
      hub.wsHub.broadcast(DEMO_MATCH_ID, {
        type: 'chat',
        matchId: DEMO_MATCH_ID,
        message: {
          id: crypto.randomUUID(),
          matchId: DEMO_MATCH_ID,
          userId: crypto.randomUUID(),
          authorName: 'Aarav',
          text: 'Nice start!',
          createdAt: nowIso,
        },
        serverTime: nowIso,
      });
      hub.wsHub.broadcast(DEMO_MATCH_ID, {
        type: 'leaderboard',
        matchId: DEMO_MATCH_ID,
        edition: 1,
        entries: [],
        serverTime: nowIso,
      });
      hub.wsHub.broadcast(DEMO_MATCH_ID, {
        type: 'summary',
        matchId: DEMO_MATCH_ID,
        edition: 1,
        innings: 1,
        language: 'en',
        items: [
          { id: '1', category: 'batting', text: 'Highlight 1', seqRefs: [1] },
          { id: '2', category: 'bowling', text: 'Highlight 2', seqRefs: [1] },
          { id: '3', category: 'result', text: 'Highlight 3', seqRefs: [1] },
        ],
        source: 'deterministic',
        asOfSeq: 1,
        serverTime: nowIso,
      });

      // Next live ball must still be seq 2 (non-ball events did not perturb lastSentSeq!)
      await commitAndBroadcast(hub);

      await waitForCondition(
        () => client.balls.length === 2 && client.nonBalls.length >= 5, // hello + 4 non-ball events
        5000,
        'all event types delivered',
      );

      expect(client.balls.map((b) => b.seq)).toEqual([1, 2]);
      const nonBallTypes = client.nonBalls.map((e) => e.type);
      expect(nonBallTypes).toEqual(
        expect.arrayContaining(['hello', 'commentary', 'chat', 'leaderboard', 'summary']),
      );
      client.ws.close();
    } finally {
      await hub.close();
    }
  });

  it('passes repeatable 50-client fan-out with replay race, disconnect/reconnect across an innings boundary, zero misses/dupes, and <1s max latency', async () => {
    const env = loadEnv({ NODE_ENV: 'test', LOG_LEVEL: 'silent' });
    const logger = createLogger('test-p4-50', 'silent');
    let replayRaceTriggered = false;

    const hub = createHubApp({
      db: testDb.handle.db,
      redis,
      env,
      logger,
      serveStaticWeb: false,
      eventBusNamespace: `p4-50-${crypto.randomBytes(4).toString('hex')}`,
      wsHubOptions: {
        replayBatchSize: 5,
        onBeforeReplayQuery: async ({ highWaterSeq }) => {
          // Force a ball commit RIGHT DURING the replay query when clients connect at H=12!
          if (!replayRaceTriggered && highWaterSeq === 12) {
            replayRaceTriggered = true;
            await commitAndBroadcast(hub, {
              runsBat: 4,
              runsExtra: 0,
              extraType: 'none',
              isWicket: false,
            });
          }
        },
      },
    });
    await hub.ready;
    await new Promise<void>((resolve) => hub.server.listen(0, '127.0.0.1', () => resolve()));

    const allClients = new Map<
      string,
      {
        seqs: number[];
        latenciesMs: number[];
        ws: WebSocket;
      }
    >();

    const attachSocket = async (id: string, since: number, liveAfterSeq: number) => {
      const port = (hub.server.address() as AddressInfo).port;
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo&since=${since}`);
      const existing = allClients.get(id) ?? { seqs: [], latenciesMs: [], ws };
      existing.ws = ws;
      allClients.set(id, existing);

      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`Connect timeout ${id}`)), 5000);
        ws.on('message', (raw) => {
          const receivedAt = Date.now();
          const ev = WsServerEventSchema.parse(JSON.parse(raw.toString()));
          if (ev.type === 'ball') {
            existing.seqs.push(ev.seq);
            if (ev.seq > liveAfterSeq) {
              existing.latenciesMs.push(Math.max(0, receivedAt - Date.parse(ev.serverTime)));
            }
          }
        });
        ws.once('open', () => {
          clearTimeout(timer);
          resolve();
        });
        ws.once('error', (err) => {
          clearTimeout(timer);
          reject(err);
        });
      });
    };

    try {
      // Seed 4 sixes (24 runs) + 8 wickets in Innings 1 (seq 1..12) so Innings 1 ends on 28/10 (target 29)
      for (let i = 0; i < 4; i++) {
        await commitAndBroadcast(hub, {
          runsBat: 6,
          runsExtra: 0,
          extraType: 'none',
          isWicket: false,
        });
      }
      for (let i = 0; i < 8; i++) {
        await commitAndBroadcast(hub, {
          runsBat: 0,
          runsExtra: 0,
          extraType: 'none',
          isWicket: true,
          wicketType: 'bowled',
        });
      }

      // Connect all 50 clients while H=12 (first client triggers seq 13 right during the replay query!).
      await Promise.all(
        Array.from({ length: 50 }, (_, idx) => attachSocket(`client-${idx + 1}`, 0, 13)),
      );

      await waitForCondition(
        () => Array.from(allClients.values()).every((c) => c.seqs.length >= 13),
        10_000,
        'all 50 clients caught up to seq 13',
      );
      expect(replayRaceTriggered).toBe(true);

      // Disconnect 10 clients (client-41..client-50) right before the innings boundary!
      const disconnectedIds = Array.from({ length: 10 }, (_, i) => `client-${41 + i}`);
      for (const id of disconnectedIds) {
        allClients.get(id)!.ws.close();
      }
      await waitForCondition(
        () => hub.wsHub.getConnectionCount(DEMO_MATCH_ID) === 40,
        5000,
        '10 clients disconnected cleanly',
      );

      // Commit 5 balls across the INNINGS BOUNDARY while those 10 clients are offline:
      // seq 14: wicket #9 (Innings 1)
      // seq 15: wicket #10 (Innings 1 ends at 28/10, target 29 -> innings_break!)
      // seq 16, 17, 18: Innings 2 balls 1, 2, 3!
      await commitAndBroadcast(hub, {
        runsBat: 0,
        runsExtra: 0,
        extraType: 'none',
        isWicket: true,
        wicketType: 'caught',
      });
      await commitAndBroadcast(hub, {
        runsBat: 0,
        runsExtra: 0,
        extraType: 'none',
        isWicket: true,
        wicketType: 'lbw',
      });
      await commitAndBroadcast(hub, {
        runsBat: 4,
        runsExtra: 0,
        extraType: 'none',
        isWicket: false,
      });
      await commitAndBroadcast(hub, {
        runsBat: 1,
        runsExtra: 0,
        extraType: 'none',
        isWicket: false,
      });
      await commitAndBroadcast(hub, {
        runsBat: 2,
        runsExtra: 0,
        extraType: 'none',
        isWicket: false,
      });

      // Reconnect the 10 disconnected clients from their last contiguous seq (13) while live balls keep arriving!
      await Promise.all(
        disconnectedIds.map((id) => {
          const lastSeq = allClients.get(id)!.seqs[allClients.get(id)!.seqs.length - 1] ?? 0;
          return attachSocket(id, lastSeq, 18);
        }),
      );

      // Commit 4 more live balls in Innings 2 (seq 19..22) for all 50 connected clients!
      for (let i = 0; i < 4; i++) {
        await commitAndBroadcast(hub, {
          runsBat: (i % 2) + 1,
          runsExtra: 0,
          extraType: 'none',
          isWicket: false,
        });
      }

      await waitForCondition(
        () => Array.from(allClients.values()).every((c) => c.seqs.length === 22),
        8000,
        'all 50 clients received all 22 balls',
      );

      // Compare every single client's exact seq list with REST GET /api/matches/demo/balls?since=0
      const restRes = await request(hub.app).get('/api/matches/demo/balls?since=0').expect(200);
      const restBalls = BallsResponseSchema.parse(restRes.body).balls;
      const expectedSeqs = restBalls.map((b) => b.seq);
      expect(expectedSeqs).toEqual(Array.from({ length: 22 }, (_, i) => i + 1));

      // Confirm innings boundary was crossed (both innings 1 and innings 2 present in history!)
      expect(restBalls.some((b) => b.innings === 1)).toBe(true);
      expect(restBalls.some((b) => b.innings === 2)).toBe(true);

      let missingTotal = 0;
      let duplicateTotal = 0;
      let outOfOrderTotal = 0;
      let maxLatencyMs = 0;

      for (const [_clientId, record] of allClients.entries()) {
        const seen = new Set<number>();
        for (let i = 0; i < record.seqs.length; i++) {
          const s = record.seqs[i]!;
          if (seen.has(s)) {
            duplicateTotal += 1;
          }
          seen.add(s);
          if (i > 0 && s <= record.seqs[i - 1]!) {
            outOfOrderTotal += 1;
          }
        }
        for (const expected of expectedSeqs) {
          if (!seen.has(expected)) {
            missingTotal += 1;
          }
        }
        expect(record.seqs).toEqual(expectedSeqs);

        for (const lat of record.latenciesMs) {
          if (lat > maxLatencyMs) {
            maxLatencyMs = lat;
          }
        }
      }

      expect(missingTotal).toBe(0);
      expect(duplicateTotal).toBe(0);
      expect(outOfOrderTotal).toBe(0);
      expect(maxLatencyMs).toBeLessThan(1000);
    } finally {
      for (const client of allClients.values()) {
        client.ws.close();
      }
      await hub.close();
    }
  }, 30_000);
});
