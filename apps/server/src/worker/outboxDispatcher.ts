import { and, asc, eq, gt, isNull } from 'drizzle-orm';
import type { Logger } from 'pino';
import { WsBallEventSchema, WsServerEventSchema, type WsServerEvent } from '@krikbuzz/shared';
import type { AppDatabase } from '../db/client.js';
import { deliveries, eventOutbox, matches } from '../db/schema.js';
import type { RealtimePublisher } from '../lib/realtimeBus.js';
import type { WebSocketHub } from '../ws/hub.js';

/**
 * Retries any unpublished rows in event_outbox (published_at IS NULL) and publishes them
 * through Redis + local hub broadcast. Safe under duplicates thanks to dedupeKey + client/hub seq dedup.
 */
export async function flushPendingOutbox(params: {
  db: AppDatabase;
  publisher?: RealtimePublisher;
  localBroadcast?: (matchId: string, event: WsServerEvent) => void;
  limit?: number;
}): Promise<number> {
  const { db, publisher, localBroadcast, limit = 50 } = params;
  const rows = await db
    .select()
    .from(eventOutbox)
    .where(isNull(eventOutbox.publishedAt))
    .orderBy(asc(eventOutbox.createdAt))
    .limit(limit);

  let dispatched = 0;
  for (const row of rows) {
    const parsed = WsServerEventSchema.safeParse(row.payload);
    if (!parsed.success) {
      await db
        .update(eventOutbox)
        .set({ publishedAt: new Date() })
        .where(eq(eventOutbox.id, row.id));
      continue;
    }

    if (localBroadcast) {
      localBroadcast(row.matchId, parsed.data);
    }
    const published = publisher
      ? await publisher.publish(row.matchId, parsed.data)
      : Boolean(localBroadcast);
    if (published) {
      await db
        .update(eventOutbox)
        .set({ publishedAt: new Date() })
        .where(eq(eventOutbox.id, row.id));
      dispatched += 1;
    }
  }
  return dispatched;
}

/**
 * Reconciles an active WebSocketHub against PostgreSQL after a Redis pub/sub interruption.
 * Even if the missed event was the very last delivery (with no subsequent publish),
 * this queries matches.last_seq and broadcasts any deliveries newer than the hub's known cursor.
 */
export async function reconcileHubWithDatabase(params: {
  db: AppDatabase;
  wsHub: WebSocketHub;
  lastBroadcastSeqByMatch: Map<string, number>;
}): Promise<number> {
  const { db, wsHub, lastBroadcastSeqByMatch } = params;
  const matchRows = await db.select().from(matches);
  let reconciledCount = 0;

  for (const match of matchRows) {
    const knownSeq = lastBroadcastSeqByMatch.get(match.id) ?? 0;
    if (match.lastSeq <= knownSeq) {
      continue;
    }

    const missed = await db
      .select()
      .from(deliveries)
      .where(and(eq(deliveries.matchId, match.id), gt(deliveries.seq, knownSeq)))
      .orderBy(asc(deliveries.seq))
      .limit(100);

    for (const row of missed) {
      const ev = WsBallEventSchema.parse({
        type: 'ball',
        matchId: row.matchId,
        seq: row.seq,
        edition: row.edition,
        innings: row.innings,
        over: row.over,
        ballInOver: row.ballInOver,
        deliveryInOver: row.deliveryInOver,
        legalBall: row.legalBall,
        outcome: {
          runsBat: row.runsBat,
          runsExtra: row.runsExtra,
          runsTotal: row.runsTotal,
          extraType: row.extraType,
          isWicket: row.isWicket,
          wicketType: row.wicketType,
          dismissedPlayerId: row.dismissedPlayerId,
          isBoundary: row.isBoundary,
          boundaryType: row.boundaryType,
          isFreeHit: row.isFreeHit,
          outcomeCode: row.outcomeCode,
        },
        commentaryText: row.commentaryText,
        commentarySource: row.commentarySource,
        snapshot: row.snapshot,
        serverTime: row.createdAt.toISOString(),
      });
      wsHub.broadcast(match.id, ev);
      lastBroadcastSeqByMatch.set(match.id, row.seq);
      reconciledCount += 1;
    }
  }

  return reconciledCount;
}

export class OutboxReconcilerWorker {
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private readonly lastBroadcastSeqByMatch = new Map<string, number>();

  constructor(
    private readonly db: AppDatabase,
    private readonly wsHub: WebSocketHub,
    private readonly publisher: RealtimePublisher,
    private readonly logger?: Logger,
    private readonly intervalMs = 3000,
  ) {}

  public noteDispatchedBall(matchId: string, seq: number): void {
    const prev = this.lastBroadcastSeqByMatch.get(matchId) ?? 0;
    if (seq > prev) {
      this.lastBroadcastSeqByMatch.set(matchId, seq);
    }
  }

  public start(): void {
    if (this.running) return;
    this.running = true;
    this.timer = setInterval(() => {
      void this.runOnce();
    }, this.intervalMs);
  }

  public async runOnce(): Promise<void> {
    try {
      await flushPendingOutbox({
        db: this.db,
        publisher: this.publisher,
        localBroadcast: (m, e) => this.wsHub.broadcast(m, e),
      });
      await reconcileHubWithDatabase({
        db: this.db,
        wsHub: this.wsHub,
        lastBroadcastSeqByMatch: this.lastBroadcastSeqByMatch,
      });
    } catch (err) {
      this.logger?.warn({ err }, 'Outbox/reconciliation tick failed');
    }
  }

  public stop(): void {
    this.running = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
