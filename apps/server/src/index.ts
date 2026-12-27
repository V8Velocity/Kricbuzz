import { createHubApp } from './app.js';
import { loadEnv } from './config/env.js';
import { createDatabase } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import { seedDatabase } from './db/seed.js';
import { createLlmAdapter } from './lib/llmAdapter.js';
import { createLogger } from './lib/logger.js';
import { createRedisHandle } from './lib/redis.js';
import { CommentaryWorker } from './worker/commentaryWorker.js';
import { OutboxReconcilerWorker } from './worker/outboxDispatcher.js';
import { SimulatorWorker } from './worker/simulator.js';

async function main(): Promise<void> {
  const env = loadEnv();
  const logger = createLogger('hub', env.LOG_LEVEL);

  if (process.env.AUTO_MIGRATE_AND_SEED === 'true') {
    logger.info('Running idempotent startup migrations and seed');
    await runMigrations(env.DATABASE_URL);
  }

  const dbHandle = createDatabase(env.DATABASE_URL);
  if (process.env.AUTO_MIGRATE_AND_SEED === 'true') {
    await seedDatabase(dbHandle.db);
  }

  const redisHandle = createRedisHandle(env.REDIS_URL, logger);

  const redisConnected = await redisHandle.ping();
  logger.info({ redisConnected }, 'Redis health check completed');

  const llm = createLlmAdapter(env);
  const hubApp = createHubApp({
    db: dbHandle.db,
    redis: redisHandle,
    env,
    logger,
    llm,
  });

  await hubApp.ready;

  const commentaryWorker = new CommentaryWorker(dbHandle.db, llm, {
    publisher: hubApp.publisher,
    localBroadcast: (matchId, event) => hubApp.wsHub.broadcast(matchId, event),
    logger,
  });
  commentaryWorker.start();

  const outboxReconciler = new OutboxReconcilerWorker(
    dbHandle.db,
    hubApp.wsHub,
    hubApp.publisher,
    logger,
  );
  outboxReconciler.start();

  let embeddedSimulator: SimulatorWorker | null = null;
  if (process.env.RUN_EMBEDDED_SIMULATOR === 'true') {
    embeddedSimulator = new SimulatorWorker({
      db: dbHandle.db,
      redis: redisHandle,
      logger,
      matchId: env.SIMULATOR_MATCH_ID,
      intervalMs: env.SIMULATOR_INTERVAL_MS,
      heartbeatMs: env.SIMULATOR_HEARTBEAT_MS,
      publisher: hubApp.publisher,
      localBroadcast: (matchId, event) => hubApp.wsHub.broadcast(matchId, event),
    });
    void embeddedSimulator.start();
    logger.info({ matchId: env.SIMULATOR_MATCH_ID }, 'Embedded simulator worker started');
  }

  await new Promise<void>((resolve) => {
    hubApp.server.listen(env.PORT, env.HOST, () => {
      logger.info(
        {
          host: env.HOST,
          port: env.PORT,
          httpUrl: `http://${env.HOST}:${env.PORT}`,
          wsUrl: `ws://${env.HOST}:${env.PORT}/ws`,
        },
        'Krikbuzz Live hub listening',
      );
      resolve();
    });
  });

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    logger.info({ signal }, 'Shutting down hub gracefully');
    try {
      embeddedSimulator?.stop();
      outboxReconciler.stop();
      commentaryWorker.stop();
      await hubApp.close();
      await redisHandle.close();
      await dbHandle.close();
      logger.info('Hub shutdown complete');
      process.exit(0);
    } catch (err) {
      logger.error({ err }, 'Error during hub shutdown');
      process.exit(1);
    }
  };

  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });
  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });
}

main().catch((err) => {
  console.error('[hub] Fatal startup error:', err);
  process.exit(1);
});
