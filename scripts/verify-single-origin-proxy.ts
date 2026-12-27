import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';
import WebSocket from 'ws';
import {
  HealthResponseSchema,
  MatchesListResponseSchema,
  WsServerEventSchema,
  type WsServerEvent,
} from '@krikbuzz/shared';
import { createHubApp } from '../apps/server/src/app.js';
import { loadEnv } from '../apps/server/src/config/env.js';
import { seedDatabase } from '../apps/server/src/db/seed.js';
import { createLogger } from '../apps/server/src/lib/logger.js';
import { createRedisHandle } from '../apps/server/src/lib/redis.js';
import { setupIsolatedTestDb } from '../apps/server/src/test/testDb.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(__dirname, '../apps/web');

function waitForMessage(ws: WebSocket): Promise<WsServerEvent> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error('Timed out waiting for proxied WS message')),
      5000,
    );
    ws.once('message', (raw) => {
      clearTimeout(timer);
      try {
        resolve(WsServerEventSchema.parse(JSON.parse(raw.toString())));
      } catch (err) {
        reject(err);
      }
    });
    ws.once('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

async function main(): Promise<void> {
  const env = loadEnv({ NODE_ENV: 'test', LOG_LEVEL: 'silent' });
  const logger = createLogger('verify-proxy', 'silent');
  const testDb = await setupIsolatedTestDb();
  const redis = createRedisHandle(env.REDIS_URL, logger);

  await testDb.truncateAll();
  await seedDatabase(testDb.handle.db);

  const hub = createHubApp({
    db: testDb.handle.db,
    redis,
    env,
    logger,
    serveStaticWeb: false,
  });

  await new Promise<void>((resolve) => {
    hub.server.listen(0, '127.0.0.1', () => resolve());
  });
  const hubPort = (hub.server.address() as AddressInfo).port;
  const hubOrigin = `http://127.0.0.1:${hubPort}`;

  process.env.VITE_API_PROXY_TARGET = hubOrigin;
  const viteServer = await createViteServer({
    root: webRoot,
    configFile: path.join(webRoot, 'vite.config.ts'),
    server: {
      host: '127.0.0.1',
      port: 0,
      strictPort: false,
    },
    logLevel: 'silent',
  });

  try {
    await viteServer.listen();
    const viteAddress = viteServer.httpServer?.address() as AddressInfo | null;
    if (!viteAddress) {
      throw new Error('Vite dev server failed to bind an address');
    }

    const viteOrigin = `http://127.0.0.1:${viteAddress.port}`;
    const viteWsOrigin = `ws://127.0.0.1:${viteAddress.port}`;

    // 1. Verify GET /api/health via Vite proxy
    const healthRes = await fetch(`${viteOrigin}/api/health`);
    if (healthRes.status !== 200) {
      throw new Error(`Expected 200 from proxied /api/health, got ${healthRes.status}`);
    }
    const healthJson = HealthResponseSchema.parse(await healthRes.json());
    if (healthJson.status !== 'ok') {
      throw new Error(`Unexpected health payload: ${JSON.stringify(healthJson)}`);
    }

    // 2. Verify GET /api/matches via Vite proxy
    const matchesRes = await fetch(`${viteOrigin}/api/matches`);
    if (matchesRes.status !== 200) {
      throw new Error(`Expected 200 from proxied /api/matches, got ${matchesRes.status}`);
    }
    const matchesJson = MatchesListResponseSchema.parse(await matchesRes.json());
    const demo = matchesJson.matches.find((m) => m.id === 'demo');
    if (!demo || demo.title !== 'India vs Australia') {
      throw new Error('Expected seeded demo match through Vite proxy');
    }

    // 3. Verify WS /ws?matchId=demo&since=0 via Vite proxy (same origin)
    const ws = new WebSocket(`${viteWsOrigin}/ws?matchId=demo&since=0`, {
      headers: { Origin: viteOrigin },
    });

    const hello = await waitForMessage(ws);
    if (hello.type !== 'hello' || hello.matchId !== 'demo' || hello.nextPrediction.over !== 1) {
      throw new Error(`Unexpected WS hello payload through Vite proxy: ${JSON.stringify(hello)}`);
    }

    const pongPromise = waitForMessage(ws);
    ws.send(JSON.stringify({ type: 'ping' }));
    const pong = await pongPromise;
    if (pong.type !== 'pong') {
      throw new Error(`Expected WS pong through Vite proxy, got ${JSON.stringify(pong)}`);
    }

    ws.close();

    console.log(
      `[verify:proxy] Verified single-origin HTTP (/api/health, /api/matches) and native WebSocket (/ws) via Vite dev proxy at ${viteOrigin} -> ${hubOrigin}`,
    );
  } finally {
    await viteServer.close();
    await hub.close();
    await redis.close();
    await testDb.close();
  }
}

main().catch((err) => {
  console.error('[verify:proxy] Verification failed:', err);
  process.exit(1);
});
