import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { eq } from 'drizzle-orm';
import type { Logger } from 'pino';
import { loadEnv } from '../config/env.js';
import { createDatabase, type AppDatabase } from '../db/client.js';
import { matches } from '../db/schema.js';
import { createLogger } from '../lib/logger.js';
import { createRedisHandle, type RedisHandle } from '../lib/redis.js';

export interface SimulatorWorkerOptions {
  db: AppDatabase;
  redis: RedisHandle;
  logger: Logger;
  matchId: string;
  intervalMs: number;
  heartbeatMs: number;
}

export interface SimulatorTickReport {
  matchFound: boolean;
  matchId: string;
  edition: number | null;
  innings: number | null;
  lastSeq: number | null;
  redisReachable: boolean;
  phaseStatus: 'foundation_standby';
}

/**
 * Independently runnable simulator worker process.
 *
 * Phase 01 establishes process isolation, PostgreSQL/Redis connectivity, and durable match inspection.
 * Phase 03 plugs the deterministic cricket scoring reducer, transactional delivery writes, and lock-guarded
 * next_due_at loop directly into tick().
 */
export class SimulatorWorker {
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(private readonly options: SimulatorWorkerOptions) {}

  public async tick(): Promise<SimulatorTickReport> {
    const [row] = await this.options.db
      .select({
        id: matches.id,
        currentEdition: matches.currentEdition,
        currentInnings: matches.currentInnings,
        lastSeq: matches.lastSeq,
      })
      .from(matches)
      .where(eq(matches.id, this.options.matchId))
      .limit(1);

    const redisReachable = await this.options.redis.ping();

    if (!row) {
      this.options.logger.warn(
        { matchId: this.options.matchId, redisReachable },
        'Simulator target match not found in database (run npm run db:seed)',
      );
      return {
        matchFound: false,
        matchId: this.options.matchId,
        edition: null,
        innings: null,
        lastSeq: null,
        redisReachable,
        phaseStatus: 'foundation_standby',
      };
    }

    const report: SimulatorTickReport = {
      matchFound: true,
      matchId: row.id,
      edition: row.currentEdition,
      innings: row.currentInnings,
      lastSeq: row.lastSeq,
      redisReachable,
      phaseStatus: 'foundation_standby',
    };

    this.options.logger.info(
      {
        ...report,
        configuredDeliveryIntervalMs: this.options.intervalMs,
      },
      'Simulator worker heartbeat (Phase 01 foundation standby; delivery engine activates in Phase 03)',
    );

    return report;
  }

  public async start(): Promise<void> {
    if (this.running) {
      return;
    }
    this.running = true;
    await this.tick();

    this.timer = setInterval(() => {
      void this.tick().catch((err) => {
        this.options.logger.error(
          { err: err instanceof Error ? err.message : String(err) },
          'Simulator worker tick failed',
        );
      });
    }, this.options.heartbeatMs);
  }

  public stop(): void {
    this.running = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}

const isMainModule =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMainModule) {
  const env = loadEnv();
  const logger = createLogger('simulator-worker', env.LOG_LEVEL);
  const dbHandle = createDatabase(env.DATABASE_URL);
  const redisHandle = createRedisHandle(env.REDIS_URL, logger);

  const worker = new SimulatorWorker({
    db: dbHandle.db,
    redis: redisHandle,
    logger,
    matchId: env.SIMULATOR_MATCH_ID,
    intervalMs: env.SIMULATOR_INTERVAL_MS,
    heartbeatMs: env.SIMULATOR_HEARTBEAT_MS,
  });

  const runOnce = process.argv.includes('--once');

  const cleanup = async () => {
    worker.stop();
    await redisHandle.close();
    await dbHandle.close();
  };

  if (runOnce) {
    worker
      .tick()
      .then(async (report) => {
        await cleanup();
        process.exit(report.matchFound ? 0 : 1);
      })
      .catch(async (err) => {
        logger.error({ err }, 'Simulator --once failed');
        await cleanup();
        process.exit(1);
      });
  } else {
    worker.start().catch(async (err) => {
      logger.error({ err }, 'Simulator startup failed');
      await cleanup();
      process.exit(1);
    });

    const shutdown = async (signal: string) => {
      logger.info({ signal }, 'Stopping simulator worker gracefully');
      await cleanup();
      process.exit(0);
    };

    process.on('SIGINT', () => {
      void shutdown('SIGINT');
    });
    process.on('SIGTERM', () => {
      void shutdown('SIGTERM');
    });
  }
}
