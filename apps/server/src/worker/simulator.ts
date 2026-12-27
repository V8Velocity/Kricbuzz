import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Logger } from 'pino';
import type { WsServerEvent } from '@krikbuzz/shared';
import { loadEnv } from '../config/env.js';
import { createDatabase, type AppDatabase } from '../db/client.js';
import { createLogger } from '../lib/logger.js';
import { createRedisEventPublisher, type RealtimePublisher } from '../lib/realtimeBus.js';
import { createRedisHandle, type RedisHandle } from '../lib/redis.js';
import {
  advanceMatchDelivery,
  dispatchCommittedBallEvent,
  type DeliveryTransactionHooks,
} from '../services/deliveryService.js';
import { generateAndStoreInningsHighlights } from '../services/highlightsService.js';
import { dispatchLeaderboardUpdate } from '../services/predictionService.js';

export interface SimulatorWorkerOptions {
  db: AppDatabase;
  redis: RedisHandle;
  logger: Logger;
  matchId: string;
  intervalMs: number;
  heartbeatMs: number;
  hooks?: DeliveryTransactionHooks;
  eventBusNamespace?: string;
  /** Optional shared publisher (prevents self-echo when embedded inside a Hub process). */
  publisher?: RealtimePublisher;
  /** Optional direct local hub broadcast so connected sockets receive balls, leaderboards, and summaries even if Redis Pub/Sub hiccups. */
  localBroadcast?: (matchId: string, event: WsServerEvent) => void;
}

export interface SimulatorTickReport {
  matchFound: boolean;
  advanced: boolean;
  matchId: string;
  edition: number | null;
  innings: number | null;
  lastSeq: number | null;
  nextDueAt: Date | null;
  redisReachable: boolean;
  phaseStatus: 'active';
}

/**
 * Always-running independent simulator worker process.
 *
 * Uses PostgreSQL row-level locks (FOR UPDATE) + persisted next_due_at checks via
 * advanceMatchDelivery() so starting multiple worker replicas never double-advances a tick,
 * and restarting resumes seamlessly from the last committed seq and snapshot.
 */
export class SimulatorWorker {
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private inFlight = false;
  private readonly publisher: RealtimePublisher;

  constructor(private readonly options: SimulatorWorkerOptions) {
    this.publisher =
      options.publisher ??
      createRedisEventPublisher(
        options.redis,
        options.logger,
        options.eventBusNamespace ?? 'default',
      );
  }

  public async tick(tickOptions?: { force?: boolean; now?: Date }): Promise<SimulatorTickReport> {
    const result = await advanceMatchDelivery(this.options.db, {
      matchId: this.options.matchId,
      intervalMs: this.options.intervalMs,
      respectDueTime: !(tickOptions?.force ?? false),
      hooks: this.options.hooks,
      now: tickOptions?.now,
    });

    if (result.status === 'not_found') {
      const redisReachable = await this.options.redis.ping();
      this.options.logger.warn(
        { matchId: this.options.matchId, redisReachable },
        'Simulator target match not found in database (run npm run db:seed)',
      );
      return {
        matchFound: false,
        advanced: false,
        matchId: this.options.matchId,
        edition: null,
        innings: null,
        lastSeq: null,
        nextDueAt: null,
        redisReachable,
        phaseStatus: 'active',
      };
    }

    if (result.status === 'not_due') {
      return {
        matchFound: true,
        advanced: false,
        matchId: result.matchId,
        edition: result.edition,
        innings: result.innings,
        lastSeq: result.lastSeq,
        nextDueAt: result.nextDueAt,
        redisReachable: this.options.redis.client.status === 'ready',
        phaseStatus: 'active',
      };
    }

    // Immediately publish committed ball to local hub + Redis without waiting on any AI call
    await dispatchCommittedBallEvent({
      db: this.options.db,
      event: result.wsBallEvent,
      publisher: this.publisher,
      localBroadcast: this.options.localBroadcast,
    });

    if (result.overSettlement || result.inningsCompleted) {
      await dispatchLeaderboardUpdate({
        db: this.options.db,
        matchId: result.matchId,
        edition: result.edition,
        settledInnings: result.overSettlement?.innings ?? result.inningsCompleted?.innings,
        settledOver: result.overSettlement?.over,
        publisher: this.publisher,
        localBroadcast: this.options.localBroadcast,
      });
    }

    if (result.inningsCompleted) {
      void generateAndStoreInningsHighlights({
        db: this.options.db,
        matchId: result.matchId,
        edition: result.inningsCompleted.edition,
        inningsNumber: result.inningsCompleted.innings,
        finalSeq: result.inningsCompleted.finalSeq,
        publisher: this.publisher,
        localBroadcast: this.options.localBroadcast,
      }).catch(() => undefined);
    }

    this.options.logger.info(
      {
        matchId: result.matchId,
        seq: result.lastSeq,
        edition: result.edition,
        innings: result.innings,
        over: result.delivery.over,
        ballInOver: result.delivery.ballInOver,
        outcome: result.delivery.outcome.outcomeCode,
        score: `${result.snapshot.battingTeamCode} ${result.snapshot.score.runs}/${result.snapshot.score.wickets} (${result.snapshot.score.oversDisplay})`,
        nextDueAt: result.nextDueAt.toISOString(),
      },
      'Simulator committed delivery',
    );

    return {
      matchFound: true,
      advanced: true,
      matchId: result.matchId,
      edition: result.edition,
      innings: result.innings,
      lastSeq: result.lastSeq,
      nextDueAt: result.nextDueAt,
      redisReachable: this.options.redis.client.status === 'ready',
      phaseStatus: 'active',
    };
  }

  public async start(): Promise<void> {
    if (this.running) {
      return;
    }
    this.running = true;
    const redisReachable = await this.options.redis.ping();
    this.options.logger.info(
      {
        matchId: this.options.matchId,
        intervalMs: this.options.intervalMs,
        redisReachable,
      },
      'Simulator worker started',
    );

    await this.runLoopIteration();
  }

  public stop(): void {
    this.running = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private scheduleNext(delayMs: number): void {
    if (!this.running) {
      return;
    }
    const clampedDelay = Math.max(50, Math.min(this.options.intervalMs, Math.round(delayMs)));
    this.timer = setTimeout(() => {
      void this.runLoopIteration();
    }, clampedDelay);
  }

  private async runLoopIteration(): Promise<void> {
    if (!this.running || this.inFlight) {
      return;
    }
    this.inFlight = true;
    let nextDelay = this.options.intervalMs;

    try {
      const report = await this.tick();
      if (!report.matchFound) {
        nextDelay = this.options.heartbeatMs;
      } else if (report.nextDueAt) {
        nextDelay = Math.max(50, report.nextDueAt.getTime() - Date.now());
      }
    } catch (err) {
      this.options.logger.error(
        { err: err instanceof Error ? err.message : String(err) },
        'Simulator worker iteration failed',
      );
      nextDelay = Math.min(this.options.intervalMs, 1000);
    } finally {
      this.inFlight = false;
      this.scheduleNext(nextDelay);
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
  const force = process.argv.includes('--force');

  const cleanup = async () => {
    worker.stop();
    await redisHandle.close();
    await dbHandle.close();
  };

  if (runOnce) {
    redisHandle
      .ping()
      .then(() => worker.tick({ force }))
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
