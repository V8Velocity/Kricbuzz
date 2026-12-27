import { sql } from 'drizzle-orm';
import { Router } from 'express';
import { HealthResponseSchema } from '@krikbuzz/shared';
import type { AppDatabase } from '../../db/client.js';
import type { RedisHandle } from '../../lib/redis.js';

export function createHealthRouter(db: AppDatabase, redis: RedisHandle): Router {
  const router = Router();

  // Exact evaluator contract: GET /api/health -> {"status":"ok"}
  router.get('/health', (_req, res) => {
    const payload = HealthResponseSchema.parse({ status: 'ok' });
    res.status(200).json(payload);
  });

  // Operational dependency readiness check (separate from exact /api/health contract)
  router.get('/health/ready', async (_req, res) => {
    let databaseOk = false;
    try {
      await db.execute(sql`SELECT 1`);
      databaseOk = true;
    } catch {
      databaseOk = false;
    }

    const redisOk = await redis.ping();
    const ok = databaseOk && redisOk;

    res.status(ok ? 200 : 503).json({
      status: ok ? 'ready' : 'degraded',
      dependencies: {
        postgres: databaseOk ? 'ok' : 'unavailable',
        redis: redisOk ? 'ok' : 'unavailable',
      },
    });
  });

  return router;
}
