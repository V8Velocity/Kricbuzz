import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import WebSocket from 'ws';
import { BallsResponseSchema, WsServerEventSchema } from '@krikbuzz/shared';
import { createHubApp, type RunningHubApp } from '../apps/server/src/app.js';
import { loadEnv } from '../apps/server/src/config/env.js';
import { DEMO_MATCH_ID } from '../apps/server/src/db/demoFixture.js';
import { seedDatabase } from '../apps/server/src/db/seed.js';
import type { DeliveryInput } from '../apps/server/src/engine/cricketReducer.js';
import { createLogger } from '../apps/server/src/lib/logger.js';
import { createRedisHandle } from '../apps/server/src/lib/redis.js';
import {
  advanceMatchDelivery,
  dispatchCommittedBallEvent,
} from '../apps/server/src/services/deliveryService.js';
import { setupIsolatedTestDb } from '../apps/server/src/test/testDb.js';

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) {
    return 0;
  }
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, idx)]!;
}

async function waitFor(predicate: () => boolean, timeoutMs: number, label: string): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

async function main(): Promise<void> {
  const env = loadEnv({ NODE_ENV: 'test', LOG_LEVEL: 'silent' });
  const logger = createLogger('verify-50clients', 'silent');
  const testDb = await setupIsolatedTestDb();
  const redis = createRedisHandle(env.REDIS_URL, logger);

  await testDb.truncateAll();
  await seedDatabase(testDb.handle.db);

  let replayRaceForced = false;
  const hubBox: { current?: RunningHubApp } = {};

  const commitBall = async (overrideOutcome?: DeliveryInput) => {
    const activeHub = hubBox.current;
    if (!activeHub) {
      throw new Error('Hub not initialized');
    }
    const res = await advanceMatchDelivery(testDb.handle.db, {
      matchId: DEMO_MATCH_ID,
      intervalMs: 2400,
      respectDueTime: false,
      overrideOutcome,
    });
    if (res.status !== 'advanced') {
      throw new Error(`Expected advanced, got ${res.status}`);
    }
    await dispatchCommittedBallEvent({
      db: testDb.handle.db,
      event: res.wsBallEvent,
      publisher: activeHub.publisher,
      localBroadcast: (matchId, ev) => activeHub.wsHub.broadcast(matchId, ev),
    });
    return res.wsBallEvent;
  };

  const hub = createHubApp({
    db: testDb.handle.db,
    redis,
    env,
    logger,
    serveStaticWeb: false,
    eventBusNamespace: `bench50-${crypto.randomBytes(4).toString('hex')}`,
    wsHubOptions: {
      replayBatchSize: 5,
      onBeforeReplayQuery: async ({ highWaterSeq }) => {
        if (!replayRaceForced && highWaterSeq === 12) {
          replayRaceForced = true;
          await commitBall({ runsBat: 4, runsExtra: 0, extraType: 'none', isWicket: false });
        }
      },
    },
  });
  hubBox.current = hub;
  await hub.ready;
  await new Promise<void>((resolve) => hub.server.listen(0, '127.0.0.1', () => resolve()));

  const port = (hub.server.address() as AddressInfo).port;
  const httpBase = `http://127.0.0.1:${port}`;
  const wsBase = `ws://127.0.0.1:${port}`;

  const clients = new Map<string, { seqs: number[]; latenciesMs: number[]; ws: WebSocket }>();

  const connectClient = async (id: string, since: number, liveAfterSeq: number) => {
    const ws = new WebSocket(`${wsBase}/ws?matchId=demo&since=${since}`);
    const entry = clients.get(id) ?? { seqs: [], latenciesMs: [], ws };
    entry.ws = ws;
    clients.set(id, entry);

    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Connect timeout ${id}`)), 5000);
      ws.on('message', (raw) => {
        const receivedAt = Date.now();
        const ev = WsServerEventSchema.parse(JSON.parse(raw.toString()));
        if (ev.type === 'ball') {
          entry.seqs.push(ev.seq);
          if (ev.seq > liveAfterSeq) {
            entry.latenciesMs.push(Math.max(0, receivedAt - Date.parse(ev.serverTime)));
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
    // 1. Seed 4 sixes (24 runs) + 8 wickets in Innings 1 (seq 1..12) so Innings 1 finishes at 28/10 (target 29)
    for (let i = 0; i < 4; i++) {
      await commitBall({ runsBat: 6, runsExtra: 0, extraType: 'none', isWicket: false });
    }
    for (let i = 0; i < 8; i++) {
      await commitBall({
        runsBat: 0,
        runsExtra: 0,
        extraType: 'none',
        isWicket: true,
        wicketType: 'bowled',
      });
    }

    // 2. Connect 50 clients (forces seq 13 right during the (0, 12] DB replay query!)
    await Promise.all(
      Array.from({ length: 50 }, (_, idx) => connectClient(`client-${idx + 1}`, 0, 13)),
    );
    await waitFor(
      () => Array.from(clients.values()).every((c) => c.seqs.length >= 13),
      10_000,
      'initial 50-client catch-up to seq 13',
    );

    // 3. Disconnect 10 clients across the Innings 1 -> Innings 2 boundary (seq 14..19)
    const disconnectedIds = Array.from({ length: 10 }, (_, idx) => `client-${41 + idx}`);
    for (const id of disconnectedIds) {
      clients.get(id)!.ws.close();
    }
    await waitFor(
      () => hub.wsHub.getConnectionCount(DEMO_MATCH_ID) === 40,
      5000,
      '10 clients closed',
    );

    // Wickets 9 and 10 end Innings 1 (28/10, target 29); seq 16..19 bowl Innings 2 balls 1..4
    await commitBall({
      runsBat: 0,
      runsExtra: 0,
      extraType: 'none',
      isWicket: true,
      wicketType: 'caught',
    });
    await commitBall({
      runsBat: 0,
      runsExtra: 0,
      extraType: 'none',
      isWicket: true,
      wicketType: 'lbw',
    });
    for (let i = 0; i < 4; i++) {
      await commitBall({ runsBat: 1, runsExtra: 0, extraType: 'none', isWicket: false });
    }

    // 4. Reconnect the 10 offline clients from their last contiguous seq while 10 more live balls arrive!
    await Promise.all(
      disconnectedIds.map((id) => {
        const lastSeq = clients.get(id)!.seqs[clients.get(id)!.seqs.length - 1] ?? 0;
        return connectClient(id, lastSeq, 19);
      }),
    );

    const totalExpectedBalls = 29;
    for (let seq = 20; seq <= totalExpectedBalls; seq++) {
      await commitBall({
        runsBat: seq % 2 === 0 ? 2 : 1,
        runsExtra: 0,
        extraType: 'none',
        isWicket: false,
      });
      // Slight spacing so latencies reflect realistic discrete deliveries
      await new Promise((resolve) => setTimeout(resolve, 60));
    }

    await waitFor(
      () => Array.from(clients.values()).every((c) => c.seqs.length === totalExpectedBalls),
      10_000,
      'all 50 clients receiving all 29 balls',
    );

    // 5. Compare every client against REST GET /api/matches/demo/balls?since=0
    const restRes = await fetch(`${httpBase}/api/matches/demo/balls?since=0`);
    const restBalls = BallsResponseSchema.parse(await restRes.json()).balls;
    const expectedSeqs = restBalls.map((b) => b.seq);

    const allLatencies: number[] = [];
    let missingCount = 0;
    let duplicateCount = 0;
    let outOfOrderCount = 0;
    let slowestClientId = 'none';
    let slowestClientMaxMs = -1;

    for (const [clientId, entry] of clients.entries()) {
      const seen = new Set<number>();
      for (let i = 0; i < entry.seqs.length; i++) {
        const s = entry.seqs[i]!;
        if (seen.has(s)) {
          duplicateCount += 1;
        }
        seen.add(s);
        if (i > 0 && s <= entry.seqs[i - 1]!) {
          outOfOrderCount += 1;
        }
      }
      for (const expected of expectedSeqs) {
        if (!seen.has(expected)) {
          missingCount += 1;
        }
      }

      const clientMax = entry.latenciesMs.length > 0 ? Math.max(...entry.latenciesMs) : 0;
      if (clientMax > slowestClientMaxMs) {
        slowestClientMaxMs = clientMax;
        slowestClientId = clientId;
      }
      allLatencies.push(...entry.latenciesMs);
    }

    allLatencies.sort((a, b) => a - b);
    const maxLatencyMs = allLatencies.length > 0 ? allLatencies[allLatencies.length - 1]! : 0;

    const summary = {
      timestamp: new Date().toISOString(),
      scope:
        'Local loopback 50-client native WS benchmark (replay race at H=12, 10 clients disconnected across Innings 1 -> Innings 2 boundary and reconnected via since=<lastSeq>, 29 total deliveries)',
      environment: {
        platform: `${os.platform()} ${os.release()} (${os.arch()})`,
        nodeVersion: process.version,
        cpus: os.cpus().length,
        totalMemoryGb: Number((os.totalmem() / 1024 ** 3).toFixed(1)),
      },
      clients: 50,
      disconnectedAndReconnectedClients: 10,
      replayRaceForced,
      inningsBoundaryCrossed:
        restBalls.some((b) => b.innings === 1) && restBalls.some((b) => b.innings === 2),
      expectedBallsPerClient: expectedSeqs.length,
      totalBallDeliveriesReceived: Array.from(clients.values()).reduce(
        (sum, c) => sum + c.seqs.length,
        0,
      ),
      liveLatencySamples: allLatencies.length,
      latencyMs: {
        p50: percentile(allLatencies, 50),
        p95: percentile(allLatencies, 95),
        p99: percentile(allLatencies, 99),
        max: maxLatencyMs,
        slowestClient: slowestClientId,
        slowestClientMaxMs,
      },
      integrity: {
        missingCount,
        duplicateCount,
        outOfOrderCount,
      },
      pass:
        replayRaceForced &&
        missingCount === 0 &&
        duplicateCount === 0 &&
        outOfOrderCount === 0 &&
        maxLatencyMs < 1000,
    };

    console.log(JSON.stringify(summary, null, 2));

    if (!summary.pass) {
      throw new Error('50-client realtime integrity or latency SLA (<1000ms) failed!');
    }
  } finally {
    for (const c of clients.values()) {
      c.ws.close();
    }
    await hub.close();
    await redis.close();
    await testDb.close();
  }
}

main().catch((err) => {
  console.error('[verify:50clients] FAILED:', err);
  process.exit(1);
});
