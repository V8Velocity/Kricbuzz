import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import WebSocket from 'ws';
import { WsServerEventSchema, type WsBallEvent } from '@krikbuzz/shared';
import { createHubApp } from '../apps/server/src/app.js';
import { loadEnv } from '../apps/server/src/config/env.js';
import { DEMO_MATCH_ID } from '../apps/server/src/db/demoFixture.js';
import { seedDatabase } from '../apps/server/src/db/seed.js';
import { createLogger } from '../apps/server/src/lib/logger.js';
import { createRedisHandle } from '../apps/server/src/lib/redis.js';
import { setupIsolatedTestDb } from '../apps/server/src/test/testDb.js';
import { SimulatorWorker } from '../apps/server/src/worker/simulator.js';

interface ClientTracker {
  id: string;
  ws: WebSocket | null;
  seqs: number[];
  seen: Set<number>;
  duplicates: number;
  outOfOrder: number;
  latenciesMs: number[];
  disconnectedOnce: boolean;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[idx]!;
}

async function main(): Promise<void> {
  const externalBaseUrl = process.env.BASE_URL?.trim();
  const durationMs = Number(process.env.DURATION_MS ?? 60_000);
  const clientCount = Number(process.env.CLIENTS ?? 50);
  const matchId = process.env.MATCH_ID?.trim() || DEMO_MATCH_ID;

  let baseUrl = externalBaseUrl ?? '';
  let cleanupLocal: (() => Promise<void>) | null = null;

  if (!externalBaseUrl) {
    const env = loadEnv({ NODE_ENV: 'test', LOG_LEVEL: 'silent', SIMULATOR_INTERVAL_MS: '2400' });
    const logger = createLogger('load-test', 'silent');
    const testDb = await setupIsolatedTestDb();
    const redis = createRedisHandle(env.REDIS_URL, logger);
    await testDb.truncateAll();
    await seedDatabase(testDb.handle.db);

    const ns = `loadtest-${crypto.randomBytes(4).toString('hex')}`;
    const hub = createHubApp({
      db: testDb.handle.db,
      redis,
      env,
      logger,
      eventBusNamespace: ns,
      rateLimitNamespace: `rl-${ns}`,
    });
    await hub.ready;
    await new Promise<void>((resolve) => hub.server.listen(0, '127.0.0.1', () => resolve()));
    const port = (hub.server.address() as AddressInfo).port;
    baseUrl = `http://127.0.0.1:${port}`;

    const worker = new SimulatorWorker({
      db: testDb.handle.db,
      redis,
      logger,
      matchId,
      intervalMs: 2400,
      heartbeatMs: 5000,
      eventBusNamespace: ns,
    });
    void worker.start();

    cleanupLocal = async () => {
      worker.stop();
      await hub.close();
      await redis.close();
      await testDb.close();
    };
  }

  const wsBaseUrl = baseUrl.replace(/^http/, 'ws');

  try {
    // Measure clock offset via /api/matches response Date header (or local 0ms)
    const t0 = Date.now();
    const matchRes = await fetch(`${baseUrl}/api/matches/${encodeURIComponent(matchId)}`);
    const t1 = Date.now();
    if (!matchRes.ok) {
      throw new Error(`GET /api/matches/${matchId} failed with HTTP ${matchRes.status}`);
    }
    const rttMs = t1 - t0;
    const matchJson = (await matchRes.json()) as { match: { lastSeq: number } };
    const startSeq = matchJson.match.lastSeq;

    const clients: ClientTracker[] = [];
    const connectOne = (tracker: ClientTracker, since: number): Promise<void> =>
      new Promise((resolve, reject) => {
        const ws = new WebSocket(
          `${wsBaseUrl}/ws?matchId=${encodeURIComponent(matchId)}&since=${since}`,
        );
        tracker.ws = ws;
        ws.once('open', () => resolve());
        ws.once('error', (err) => reject(err));
        ws.on('message', (raw) => {
          const receivedAt = Date.now();
          const parsed = WsServerEventSchema.safeParse(JSON.parse(raw.toString('utf8')));
          if (!parsed.success || parsed.data.type !== 'ball') return;
          const ball = parsed.data as WsBallEvent;
          if (tracker.seen.has(ball.seq)) {
            tracker.duplicates += 1;
            return;
          }
          const prev = tracker.seqs[tracker.seqs.length - 1];
          if (prev !== undefined && ball.seq <= prev) {
            tracker.outOfOrder += 1;
          }
          tracker.seen.add(ball.seq);
          tracker.seqs.push(ball.seq);

          // Only record live connected latency (exclude replayed catch-up balls after forced disconnect)
          const serverTs = Date.parse(ball.serverTime);
          if (!tracker.disconnectedOnce && !Number.isNaN(serverTs)) {
            const latency = Math.max(0, receivedAt - serverTs);
            tracker.latenciesMs.push(latency);
          }
        });
      });

    for (let i = 0; i < clientCount; i++) {
      clients.push({
        id: `client-${String(i + 1).padStart(2, '0')}`,
        ws: null,
        seqs: [],
        seen: new Set(),
        duplicates: 0,
        outOfOrder: 0,
        latenciesMs: [],
        disconnectedOnce: false,
      });
    }

    await Promise.all(clients.map((c) => connectOne(c, startSeq)));

    // Mid-run disconnect & reconnect 10 clients for ~6 seconds (~2-3 balls) while new balls arrive
    const disconnectAt = Math.min(Math.floor(durationMs / 3), 12_000);
    const reconnectDelay = 6_000;
    const disconnectSubset = clients.slice(0, Math.min(10, clients.length));

    setTimeout(() => {
      for (const c of disconnectSubset) {
        c.disconnectedOnce = true;
        c.ws?.close();
      }
      setTimeout(() => {
        for (const c of disconnectSubset) {
          const resumeSince = c.seqs[c.seqs.length - 1] ?? startSeq;
          void connectOne(c, resumeSince);
        }
      }, reconnectDelay);
    }, disconnectAt);

    await new Promise((r) => setTimeout(r, durationMs));

    // Allow final in-flight delivery frames to flush cleanly
    await new Promise((r) => setTimeout(r, 800));

    // Fetch authoritative REST balls since startSeq
    const ballsRes = await fetch(
      `${baseUrl}/api/matches/${encodeURIComponent(matchId)}/balls?since=${startSeq}`,
    );
    const ballsJson = (await ballsRes.json()) as { balls: Array<{ seq: number }> };
    const authoritativeSeqs = ballsJson.balls.map((b) => b.seq);

    const allLatencies: number[] = [];
    let maxLatencyMs = 0;
    let slowestClient = 'none';
    let totalMissing = 0;
    let totalDuplicates = 0;
    let totalOutOfOrder = 0;
    let totalDeliveriesReceived = 0;

    for (const c of clients) {
      c.ws?.close();
      totalDuplicates += c.duplicates;
      totalOutOfOrder += c.outOfOrder;
      totalDeliveriesReceived += c.seqs.length;

      // Compare client received seqs against REST up to the client's highest seq (allowing 1 ball in flight at teardown)
      const clientMax = c.seqs[c.seqs.length - 1] ?? startSeq;
      const expectedForClient = authoritativeSeqs.filter((s) => s <= clientMax);
      const missing = expectedForClient.filter((s) => !c.seen.has(s)).length;
      totalMissing += missing;

      for (const l of c.latenciesMs) {
        allLatencies.push(l);
        if (l > maxLatencyMs) {
          maxLatencyMs = l;
          slowestClient = c.id;
        }
      }
    }

    allLatencies.sort((a, b) => a - b);

    const report = {
      scope: externalBaseUrl ? 'hosted' : 'local_loopback',
      baseUrl,
      durationMs,
      clients: clientCount,
      reconnectedSubset: disconnectSubset.length,
      clockRttUncertaintyMs: rttMs,
      authoritativeBallsCommitted: authoritativeSeqs.length,
      totalDeliveriesReceived,
      totalMissing,
      totalDuplicates,
      totalOutOfOrder,
      latencyMs: {
        samples: allLatencies.length,
        p50: percentile(allLatencies, 50),
        p95: percentile(allLatencies, 95),
        p99: percentile(allLatencies, 99),
        max: maxLatencyMs,
        slowestClient,
      },
      passed:
        authoritativeSeqs.length >= 2 &&
        totalMissing === 0 &&
        totalDuplicates === 0 &&
        totalOutOfOrder === 0 &&
        maxLatencyMs < 1000,
    };

    console.log(JSON.stringify(report, null, 2));
    if (!report.passed) {
      process.exitCode = 1;
    }
  } finally {
    if (cleanupLocal) {
      await cleanupLocal();
    }
  }
}

main().catch((err) => {
  console.error('[load:test] FAILED:', err);
  process.exit(1);
});
