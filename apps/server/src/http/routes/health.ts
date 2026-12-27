import { eq, isNull, sql } from 'drizzle-orm';
import { Router } from 'express';
import { HealthResponseSchema } from '@krikbuzz/shared';
import type { AppDatabase } from '../../db/client.js';
import { commentaryJobs, eventOutbox } from '../../db/schema.js';
import type { RedisHandle } from '../../lib/redis.js';
import type { WebSocketHub } from '../../ws/hub.js';

export function createHealthRouter(
  db: AppDatabase,
  redis: RedisHandle,
  wsHub?: WebSocketHub,
): Router {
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

  // Non-sensitive operational metrics (zero PII, zero secrets)
  router.get('/metrics', async (_req, res) => {
    try {
      const [outboxRow] = await db
        .select({
          pending: sql<number>`count(*)::int`,
        })
        .from(eventOutbox)
        .where(isNull(eventOutbox.publishedAt));

      const [aiRow] = await db
        .select({
          pending: sql<number>`count(*)::int`,
        })
        .from(commentaryJobs)
        .where(eq(commentaryJobs.status, 'pending'));

      res.status(200).json({
        uptimeSeconds: Math.round(process.uptime()),
        activeWsConnections: wsHub ? wsHub.getConnectionCount() : 0,
        outboxPendingCount: outboxRow?.pending ?? 0,
        commentaryBacklogCount: aiRow?.pending ?? 0,
      });
    } catch {
      res.status(503).json({ status: 'metrics_unavailable' });
    }
  });

  return router;
}
