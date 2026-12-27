import { and, asc, desc, eq, sql } from 'drizzle-orm';
import {
  AppError,
  classifyRunsBucket,
  scorePredictionBucket,
  WsLeaderboardEventSchema,
  type LeaderboardEntry,
  type PredictionBucket,
  type PredictionRecord,
  type WsLeaderboardEvent,
} from '@krikbuzz/shared';
import type { AppDatabase } from '../db/client.js';
import { matches, predictions, users } from '../db/schema.js';
import type { InningsCompletedSignal, OverSettlementSignal } from '../engine/cricketReducer.js';
import type { RealtimePublisher } from '../lib/realtimeBus.js';
import type { AppTransaction } from './deliveryService.js';

function isPgUniqueViolation(err: unknown): boolean {
  if (!err || typeof err !== 'object') {
    return false;
  }
  const pgErr = err as { code?: string; cause?: { code?: string } };
  return pgErr.code === '23505' || pgErr.cause?.code === '23505';
}

export interface SubmitPredictionInput {
  userId: string;
  matchId: string;
  innings: number;
  over: number;
  bucket: PredictionBucket;
  edition?: number;
}

/**
 * Serializes prediction acceptance with delivery writes using the exact same
 * PostgreSQL row-level FOR UPDATE lock on matches(id).
 *
 * Guarantees:
 * - If a first delivery (including a wide or no-ball) commits just before this lock,
 *   the re-checked nextPrediction reflects the closed over and rejects cleanly (409).
 * - Simultaneous double POSTs for the same user/edition/innings/over hit the unique index
 *   and return 409 PREDICTION_DUPLICATE cleanly.
 */
export async function submitPredictionSerialized(
  db: AppDatabase,
  input: SubmitPredictionInput,
): Promise<PredictionRecord> {
  return db.transaction(async (tx) => {
    const [matchRow] = await tx
      .select()
      .from(matches)
      .where(eq(matches.id, input.matchId))
      .for('update');

    if (!matchRow) {
      throw new AppError('NOT_FOUND', `Match "${input.matchId}" was not found.`);
    }

    if (input.edition !== undefined && input.edition !== matchRow.currentEdition) {
      throw new AppError(
        'PREDICTION_STALE_EDITION',
        `Match is now on edition ${matchRow.currentEdition}; prediction for edition ${input.edition} was rejected.`,
      );
    }

    const nextPred = matchRow.snapshot.nextPrediction;
    if (
      !nextPred.open ||
      nextPred.over === null ||
      nextPred.innings !== input.innings ||
      nextPred.over !== input.over
    ) {
      throw new AppError(
        'PREDICTION_CLOSED',
        nextPred.open && nextPred.over !== null
          ? `Innings ${input.innings}, over ${input.over} is not open. Currently open: innings ${nextPred.innings}, over ${nextPred.over}.`
          : 'No prediction window is currently open.',
      );
    }

    try {
      const [inserted] = await tx
        .insert(predictions)
        .values({
          userId: input.userId,
          matchId: matchRow.id,
          edition: matchRow.currentEdition,
          innings: input.innings,
          over: input.over,
          bucket: input.bucket,
          status: 'pending',
        })
        .returning();

      if (!inserted) {
        throw new AppError('INTERNAL_ERROR', 'Unable to save prediction.');
      }

      return {
        id: inserted.id,
        matchId: inserted.matchId,
        edition: inserted.edition,
        innings: inserted.innings,
        over: inserted.over,
        bucket: inserted.bucket,
        status: inserted.status,
        actualRuns: inserted.actualRuns,
        actualBucket: inserted.actualBucket,
        pointsAwarded: inserted.pointsAwarded,
        createdAt: inserted.createdAt.toISOString(),
      };
    } catch (err) {
      if (isPgUniqueViolation(err)) {
        throw new AppError(
          'PREDICTION_DUPLICATE',
          `You already locked a prediction for innings ${input.innings}, over ${input.over}.`,
        );
      }
      throw err;
    }
  });
}

export interface OverSettlementOutcome {
  settledCount: number;
  voidedCount: number;
  actualBucket: PredictionBucket | null;
}

/**
 * Idempotently settles or voids all pending predictions for the completed/terminated over
 * inside the exact same DB transaction as the over-ending delivery.
 *
 * Rules:
 * - Completed 6-legal-ball over: actualRuns includes all deliveries & extras;
 *   exact bucket = +10 pts, adjacent bucket = +3 pts, opposite = 0 pts.
 * - Incomplete final over (early chase win or 10 wickets mid-over): voided (status='void', points=0).
 * - Only rows with status='pending' are touched, so repeated calls are 100% idempotent.
 */
export async function settleOverPredictionsTx(
  tx: AppTransaction,
  signal: OverSettlementSignal,
  now: Date = new Date(),
): Promise<OverSettlementOutcome> {
  const pendingRows = await tx
    .select()
    .from(predictions)
    .where(
      and(
        eq(predictions.matchId, signal.matchId),
        eq(predictions.edition, signal.edition),
        eq(predictions.innings, signal.innings),
        eq(predictions.over, signal.over),
        eq(predictions.status, 'pending'),
      ),
    );

  if (pendingRows.length === 0) {
    return {
      settledCount: 0,
      voidedCount: 0,
      actualBucket: signal.completedNaturally ? classifyRunsBucket(signal.actualRuns) : null,
    };
  }

  if (!signal.completedNaturally) {
    await tx
      .update(predictions)
      .set({
        status: 'void',
        actualRuns: signal.actualRuns,
        actualBucket: null,
        pointsAwarded: 0,
        settledAt: now,
      })
      .where(
        and(
          eq(predictions.matchId, signal.matchId),
          eq(predictions.edition, signal.edition),
          eq(predictions.innings, signal.innings),
          eq(predictions.over, signal.over),
          eq(predictions.status, 'pending'),
        ),
      );

    return {
      settledCount: 0,
      voidedCount: pendingRows.length,
      actualBucket: null,
    };
  }

  const actualBucket = classifyRunsBucket(signal.actualRuns);
  for (const row of pendingRows) {
    const pointsAwarded = scorePredictionBucket(row.bucket, actualBucket);
    await tx
      .update(predictions)
      .set({
        status: 'settled',
        actualRuns: signal.actualRuns,
        actualBucket,
        pointsAwarded,
        settledAt: now,
      })
      .where(and(eq(predictions.id, row.id), eq(predictions.status, 'pending')));
  }

  return {
    settledCount: pendingRows.length,
    voidedCount: 0,
    actualBucket,
  };
}

/**
 * Voids any remaining pending predictions for unopened overs when an innings ends early
 * (e.g. chase won in over 17 or all-out in over 14).
 */
export async function voidUnopenedInningsPredictionsTx(
  tx: AppTransaction,
  signal: InningsCompletedSignal,
  now: Date = new Date(),
): Promise<number> {
  const updated = await tx
    .update(predictions)
    .set({
      status: 'void',
      actualRuns: null,
      actualBucket: null,
      pointsAwarded: 0,
      settledAt: now,
    })
    .where(
      and(
        eq(predictions.matchId, signal.matchId),
        eq(predictions.edition, signal.edition),
        eq(predictions.innings, signal.innings),
        eq(predictions.status, 'pending'),
      ),
    )
    .returning({ id: predictions.id });

  return updated.length;
}

/**
 * Computes edition-scoped leaderboard ranked by:
 * 1. Total points DESC
 * 2. Exact hits (10-pt picks) DESC
 * 3. Total settled predictions DESC
 * 4. Display name ASC, then userId ASC (deterministic stable tie-break)
 */
export async function getEditionLeaderboard(
  db: AppDatabase,
  matchId: string,
  edition: number,
  limit = 50,
): Promise<LeaderboardEntry[]> {
  const rows = await db
    .select({
      userId: predictions.userId,
      name: users.name,
      points: sql<number>`coalesce(sum(${predictions.pointsAwarded}), 0)::int`,
      exactHits: sql<number>`count(*) filter (where ${predictions.pointsAwarded} = 10)::int`,
      totalPredictions: sql<number>`count(*)::int`,
    })
    .from(predictions)
    .innerJoin(users, eq(predictions.userId, users.id))
    .where(
      and(
        eq(predictions.matchId, matchId),
        eq(predictions.edition, edition),
        eq(predictions.status, 'settled'),
      ),
    )
    .groupBy(predictions.userId, users.name)
    .orderBy(
      desc(sql`coalesce(sum(${predictions.pointsAwarded}), 0)`),
      desc(sql`count(*) filter (where ${predictions.pointsAwarded} = 10)`),
      desc(sql`count(*)`),
      asc(users.name),
      asc(predictions.userId),
    )
    .limit(limit);

  return rows.map((row, index) => ({
    rank: index + 1,
    userId: row.userId,
    name: row.name,
    points: row.points,
    exactHits: row.exactHits,
    totalPredictions: row.totalPredictions,
  }));
}

export async function listUserMatchPredictions(
  db: AppDatabase,
  userId: string,
  matchId: string,
  edition: number,
): Promise<PredictionRecord[]> {
  const rows = await db
    .select()
    .from(predictions)
    .where(
      and(
        eq(predictions.userId, userId),
        eq(predictions.matchId, matchId),
        eq(predictions.edition, edition),
      ),
    )
    .orderBy(desc(predictions.innings), desc(predictions.over), desc(predictions.createdAt));

  return rows.map((row) => ({
    id: row.id,
    matchId: row.matchId,
    edition: row.edition,
    innings: row.innings,
    over: row.over,
    bucket: row.bucket,
    status: row.status,
    actualRuns: row.actualRuns,
    actualBucket: row.actualBucket,
    pointsAwarded: row.pointsAwarded,
    createdAt: row.createdAt.toISOString(),
  }));
}

export async function dispatchLeaderboardUpdate(params: {
  db: AppDatabase;
  matchId: string;
  edition: number;
  settledInnings?: number;
  settledOver?: number;
  publisher?: RealtimePublisher;
  localBroadcast?: (matchId: string, event: WsLeaderboardEvent) => void;
}): Promise<WsLeaderboardEvent> {
  const entries = await getEditionLeaderboard(params.db, params.matchId, params.edition);
  const event = WsLeaderboardEventSchema.parse({
    type: 'leaderboard',
    matchId: params.matchId,
    edition: params.edition,
    settledInnings: params.settledInnings,
    settledOver: params.settledOver,
    entries,
    serverTime: new Date().toISOString(),
  });

  if (params.localBroadcast) {
    params.localBroadcast(params.matchId, event);
  }
  if (params.publisher) {
    await params.publisher.publish(params.matchId, event);
  }
  return event;
}
