import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import WebSocket from 'ws';
import { createHubApp } from '../apps/server/src/app.js';
import { loadEnv } from '../apps/server/src/config/env.js';
import { seedDatabase } from '../apps/server/src/db/seed.js';
import { createLogger } from '../apps/server/src/lib/logger.js';
import { createRedisHandle } from '../apps/server/src/lib/redis.js';
import { setupIsolatedTestDb } from '../apps/server/src/test/testDb.js';

async function main(): Promise<void> {
  const externalBaseUrl = process.env.BASE_URL?.trim();
  let baseUrl = externalBaseUrl ?? '';
  let cleanup: (() => Promise<void>) | null = null;

  if (!externalBaseUrl) {
    const env = loadEnv({ NODE_ENV: 'test', LOG_LEVEL: 'silent' });
    const logger = createLogger('blackbox', 'silent');
    const testDb = await setupIsolatedTestDb();
    const redis = createRedisHandle(env.REDIS_URL, logger);
    await testDb.truncateAll();
    await seedDatabase(testDb.handle.db);

    const hub = createHubApp({
      db: testDb.handle.db,
      redis,
      env,
      logger,
      rateLimitNamespace: `bb-rl-${crypto.randomBytes(4).toString('hex')}`,
      eventBusNamespace: `bb-bus-${crypto.randomBytes(4).toString('hex')}`,
    });
    await hub.ready;
    await new Promise<void>((r) => hub.server.listen(0, '127.0.0.1', () => r()));
    baseUrl = `http://127.0.0.1:${(hub.server.address() as AddressInfo).port}`;
    cleanup = async () => {
      await hub.close();
      await redis.close();
      await testDb.close();
    };
  }

  const results: Array<{ check: string; status: string }> = [];
  const assert = (cond: boolean, name: string) => {
    if (!cond) throw new Error(`Black-box check failed: ${name}`);
    results.push({ check: name, status: 'PASS' });
  };

  try {
    // 1. GET /api/health
    const health = await fetch(`${baseUrl}/api/health`);
    const healthJson = (await health.json()) as { status?: string };
    assert(
      health.status === 200 && healthJson.status === 'ok',
      'GET /api/health -> {"status":"ok"}',
    );

    // 2. GET /api/matches
    const matchesRes = await fetch(`${baseUrl}/api/matches`);
    const matchesJson = (await matchesRes.json()) as {
      matches: Array<{
        id: string;
        nextPrediction: { open: boolean; innings: number; over: number | null };
      }>;
    };
    const demo = matchesJson.matches.find((m) => m.id === 'demo');
    assert(matchesRes.status === 200 && Boolean(demo), 'GET /api/matches includes demo');

    // 3. GET /api/matches/demo/balls?since=0
    const ballsRes = await fetch(`${baseUrl}/api/matches/demo/balls?since=0`);
    const ballsJson = (await ballsRes.json()) as { balls?: unknown[] };
    assert(
      ballsRes.status === 200 && Array.isArray(ballsJson.balls),
      'GET /api/matches/demo/balls?since=0',
    );

    // 4. POST /api/auth/signup & POST /api/auth/login
    const email = `blackbox-${crypto.randomBytes(4).toString('hex')}@example.com`;
    const password = 'Password123!';
    const signup = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, name: 'Judge Verifier' }),
    });
    const signupJson = (await signup.json()) as { token: string; user: { role: string } };
    assert(
      signup.status === 201 && signupJson.user.role === 'fan' && Boolean(signupJson.token),
      'POST /api/auth/signup -> fan + token',
    );

    const login = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    const loginJson = (await login.json()) as { token: string };
    assert(login.status === 200 && Boolean(loginJson.token), 'POST /api/auth/login -> token');

    // 5. POST /api/matches/demo/predictions
    if (demo && demo.nextPrediction.open && demo.nextPrediction.over !== null) {
      const pred = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${loginJson.token}` },
        body: JSON.stringify({
          innings: demo.nextPrediction.innings,
          over: demo.nextPrediction.over,
          bucket: '6-10',
        }),
      });
      assert(pred.status === 201, 'POST /api/matches/demo/predictions -> 201');
    }

    // 6. GET /api/matches/demo/leaderboard
    const lb = await fetch(`${baseUrl}/api/matches/demo/leaderboard`);
    assert(lb.status === 200, 'GET /api/matches/demo/leaderboard -> 200');

    // 7. POST /api/matches/demo/chat
    const chat = await fetch(`${baseUrl}/api/matches/demo/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${loginJson.token}` },
      body: JSON.stringify({ text: 'Great match centre!' }),
    });
    assert(chat.status === 201, 'POST /api/matches/demo/chat -> 201');

    // 8. POST /api/matches/demo/ask
    const ask = await fetch(`${baseUrl}/api/matches/demo/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: 'What is the current score?' }),
    });
    const askJson = (await ask.json()) as { answer?: string };
    assert(
      ask.status === 200 && typeof askJson.answer === 'string' && askJson.answer.length > 0,
      'POST /api/matches/demo/ask -> {"answer":"..."}',
    );

    // 9. POST /api/matches/demo/simulate rejected for fan (403)
    const sim = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${loginJson.token}` },
      body: JSON.stringify({}),
    });
    assert(sim.status === 403, 'POST /api/matches/demo/simulate -> 403 for fan');

    // 10. Native WebSocket /ws?matchId=demo&since=0
    const wsUrl = `${baseUrl.replace(/^http/, 'ws')}/ws?matchId=demo&since=0`;
    const wsOk = await new Promise<boolean>((resolve) => {
      const ws = new WebSocket(wsUrl);
      const timer = setTimeout(() => {
        ws.close();
        resolve(false);
      }, 4000);
      ws.on('message', (raw) => {
        const parsed = JSON.parse(raw.toString('utf8')) as { type?: string };
        if (parsed.type === 'hello') {
          clearTimeout(timer);
          ws.close();
          resolve(true);
        }
      });
      ws.on('error', () => {
        clearTimeout(timer);
        resolve(false);
      });
    });
    assert(wsOk, 'WS /ws?matchId=demo&since=0 -> hello');

    console.log(JSON.stringify({ baseUrl, passed: true, checks: results }, null, 2));
  } finally {
    if (cleanup) await cleanup();
  }
}

main().catch((err) => {
  console.error('[verify:blackbox] FAILED:', err);
  process.exit(1);
});
