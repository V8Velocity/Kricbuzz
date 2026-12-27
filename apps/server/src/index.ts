import { loadEnv } from './config/env.js';
import { createDatabase } from './db/client.js';
import { createHubApp } from './app.js';
import { createLlmAdapter } from './lib/llmAdapter.js';
import { createLogger } from './lib/logger.js';
import { createRedisHandle } from './lib/redis.js';
import { CommentaryWorker } from './worker/commentaryWorker.js';
import { OutboxReconcilerWorker } from './worker/outboxDispatcher.js';

async function main(): Promise<void> {
  const env = loadEnv();
  const logger = createLogger('hub', env.LOG_LEVEL);
  const dbHandle = createDatabase(env.DATABASE_URL);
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
