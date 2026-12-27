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
});
