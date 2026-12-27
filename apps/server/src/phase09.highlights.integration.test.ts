import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { WsServerEventSchema, type WsSummaryEvent } from '@krikbuzz/shared';
import { createHubApp } from './app.js';
import { loadEnv } from './config/env.js';
import { DEMO_MATCH_ID } from './db/demoFixture.js';
import { seedDatabase } from './db/seed.js';
import { createLogger } from './lib/logger.js';
import { createRedisHandle, type RedisHandle } from './lib/redis.js';
import { signupFan } from './services/authService.js';
import { setupIsolatedTestDb, type IsolatedTestDb } from './test/testDb.js';
import { SimulatorWorker } from './worker/simulator.js';

let testDb: IsolatedTestDb;
let redis: RedisHandle;

const env = loadEnv({ NODE_ENV: 'test', LOG_LEVEL: 'silent' });
const logger = createLogger('phase09-test', 'silent');

describe('Phase 09 · Innings highlights generation, persistence, and summary broadcast', () => {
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

  it('persists 3 grounded highlights in English and Hinglish on innings end, broadcasts summary WS events, and serves them after refresh', async () => {
    const hub = createHubApp({
      db: testDb.handle.db,
      redis,
      env,
      logger,
      rateLimitNamespace: `phase09-rl-${crypto.randomBytes(4).toString('hex')}`,
      eventBusNamespace: `phase09-bus-${crypto.randomBytes(4).toString('hex')}`,
    });
    await hub.ready;
    await new Promise<void>((resolve) => hub.server.listen(0, '127.0.0.1', () => resolve()));
    const port = (hub.server.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}`;
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=${DEMO_MATCH_ID}&since=0`);
    const summaries: WsSummaryEvent[] = [];

    await new Promise<void>((resolve, reject) => {
      ws.once('open', () => resolve());
      ws.once('error', (err) => reject(err));
    });
    ws.on('message', (raw) => {
      const parsed = WsServerEventSchema.safeParse(JSON.parse(raw.toString('utf8')));
      if (parsed.success && parsed.data.type === 'summary') {
        summaries.push(parsed.data);
      }
    });

    try {
      const admin = await signupFan(
        testDb.handle.db,
        { email: 'admin9@example.com', password: 'Password123!', name: 'Admin Nine' },
        env.SESSION_TTL_SECONDS,
      );
      await testDb.handle.pool.query(`UPDATE users SET role = 'admin' WHERE id = $1`, [
        admin.user.id,
      ]);

      // Score a boundary then take 10 wickets to end Innings 1 cleanly (short innings!)
      await fetch(`${baseUrl}/api/matches/demo/simulate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin.token}` },
        body: JSON.stringify({
          outcome: { runsBat: 4, runsExtra: 0, extraType: 'none', isWicket: false },
        }),
      });
      for (let i = 0; i < 10; i++) {
        const res = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin.token}` },
          body: JSON.stringify({
            outcome: {
              runsBat: 0,
              runsExtra: 0,
              extraType: 'none',
              isWicket: true,
              wicketType: 'bowled',
            },
          }),
        });
        expect(res.status).toBe(200);
      }

      await new Promise((r) => setTimeout(r, 100));
      expect(summaries.some((s) => s.language === 'en' && s.items.length === 3)).toBe(true);
      expect(summaries.some((s) => s.language === 'hinglish' && s.items.length === 3)).toBe(true);

      // Survives page refresh via GET /api/matches/demo/highlights
      const hlRes = await fetch(`${baseUrl}/api/matches/demo/highlights`);
      expect(hlRes.status).toBe(200);
      const hlBody = (await hlRes.json()) as {
        highlights: Array<{ language: string; items: Array<{ text: string }> }>;
      };
      expect(hlBody.highlights).toHaveLength(2);
      const en = hlBody.highlights.find((h) => h.language === 'en');
      expect(en?.items).toHaveLength(3);
      expect(en?.items[0]?.text).toContain('4/10');
    } finally {
      ws.close();
      await hub.close();
    }
  });

  it('Issue 2 regression: already-open tab connected to embedded SimulatorWorker receives Innings 1 summary live without reload and matches a fresh guest REST read', async () => {
    const hub = createHubApp({
      db: testDb.handle.db,
      redis,
      env,
      logger,
      rateLimitNamespace: `phase09-sim-rl-${crypto.randomBytes(4).toString('hex')}`,
      eventBusNamespace: `phase09-sim-bus-${crypto.randomBytes(4).toString('hex')}`,
    });
    await hub.ready;
    await new Promise<void>((resolve) => hub.server.listen(0, '127.0.0.1', () => resolve()));
    const port = (hub.server.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    // Already-open tab connects during Innings 1
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=${DEMO_MATCH_ID}&since=0`);
    const liveSummaries: WsSummaryEvent[] = [];

    await new Promise<void>((resolve, reject) => {
      ws.once('open', () => resolve());
      ws.once('error', (err) => reject(err));
    });
    ws.on('message', (raw) => {
      const parsed = WsServerEventSchema.safeParse(JSON.parse(raw.toString('utf8')));
      if (parsed.success && parsed.data.type === 'summary') {
        liveSummaries.push(parsed.data);
      }
    });

    // Embedded SimulatorWorker configured identically to apps/server/src/index.ts
    const worker = new SimulatorWorker({
      db: testDb.handle.db,
      redis,
      logger,
      matchId: DEMO_MATCH_ID,
      intervalMs: 2400,
      heartbeatMs: 5000,
      publisher: hub.publisher,
      localBroadcast: (matchId, event) => hub.wsHub.broadcast(matchId, event),
    });

    try {
      // Advance SimulatorWorker ticks until Innings 1 completes (max 150 ticks to handle extras)
      let ticks = 0;
      while (liveSummaries.length < 2 && ticks < 160) {
        await worker.tick({ force: true });
        ticks += 1;
        if (liveSummaries.length >= 2) break;
      }

      // Allow async post-commit highlight generation promise to flush
      await new Promise((r) => setTimeout(r, 150));

      const openTabEn = liveSummaries.find((s) => s.innings === 1 && s.language === 'en');
      expect(openTabEn).toBeDefined();
      expect(openTabEn?.items).toHaveLength(3);

      // Fresh guest fetches GET /api/matches/demo/highlights -> exact same 3 highlights!
      const freshGuestRes = await fetch(`${baseUrl}/api/matches/demo/highlights?edition=1`);
      expect(freshGuestRes.status).toBe(200);
      const freshBody = (await freshGuestRes.json()) as {
        highlights: Array<{ innings: number; language: string; items: Array<{ text: string }> }>;
      };
      const freshGuestEn = freshBody.highlights.find((h) => h.innings === 1 && h.language === 'en');
      expect(freshGuestEn?.items.map((i) => i.text)).toEqual(openTabEn?.items.map((i) => i.text));
    } finally {
      ws.close();
      await hub.close();
    }
  }, 30_000);
});
