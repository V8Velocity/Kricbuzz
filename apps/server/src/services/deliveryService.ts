import { and, asc, eq } from 'drizzle-orm';
import {
  AppError,
  BALLS_PER_OVER,
  DeliverySchema,
  WsBallEventSchema,
  type Delivery,
  type InningsScoreSummary,
  type MatchSnapshot,
  type OverBallChip,
  type Team,
  type WsBallEvent,
} from '@krikbuzz/shared';
import type { AppDatabase } from '../db/client.js';
import type { RealtimePublisher } from '../lib/realtimeBus.js';
import {
  commentaryJobs,
  deliveries,
  eventOutbox,
  innings,
  matchEditions,
  matches,
} from '../db/schema.js';
import {
  applyDelivery,
  buildInningsScoreSummary,
  createInitialInningsState,
  type DeliveryInput,
  type InningsCompletedSignal,
  type InningsEngineState,
  type MatchCompletedSignal,
  type MatchEngineState,
  type OverSettlementSignal,
} from '../engine/cricketReducer.js';
import { generateSeededDelivery } from '../engine/deliveryGenerator.js';
import { settleOverPredictionsTx, voidUnopenedInningsPredictionsTx } from './predictionService.js';

export type AppTransaction = Parameters<Parameters<AppDatabase['transaction']>[0]>[0];

export interface DeliveryTransactionHooks {
  /**
   * Invoked inside the delivery write transaction when an over completes (6 legal balls)
   * or an innings terminates mid-over. Phase 06 plugs prediction settlement directly here.
   */
  onOverSettlement?: (tx: AppTransaction, signal: OverSettlementSignal) => Promise<void>;
  /**
   * Invoked inside the delivery write transaction when an innings ends (Phase 09 highlights hook).
   */
  onInningsCompleted?: (tx: AppTransaction, signal: InningsCompletedSignal) => Promise<void>;
  /**
   * Invoked inside the delivery write transaction when a match edition completes.
   */
  onMatchCompleted?: (tx: AppTransaction, signal: MatchCompletedSignal) => Promise<void>;
}

export interface AdvanceMatchDeliveryOptions {
  matchId: string;
  intervalMs: number;
  /**
   * When true (background simulator workers), skips advancing if persisted next_due_at > now.
   * When false (admin POST /api/matches/:id/simulate), forces one serialized delivery immediately
   * and pushes next_due_at forward by intervalMs.
   */
  respectDueTime: boolean;
  /** Optional explicit delivery outcome override (for admin or deterministic test scenarios). */
  overrideOutcome?: DeliveryInput;
  /** Optional settlement / lifecycle hooks executed atomically in the same DB transaction. */
  hooks?: DeliveryTransactionHooks;
  /** Optional clock override for deterministic unit/integration tests. */
  now?: Date;
}

export type AdvanceMatchDeliveryResult =
  | {
      status: 'not_found';
      matchId: string;
    }
  | {
      status: 'not_due';
      matchId: string;
      edition: number;
      innings: number;
      lastSeq: number;
      nextDueAt: Date;
    }
  | {
      status: 'advanced';
      matchId: string;
      edition: number;
      innings: 1 | 2;
      lastSeq: number;
      nextDueAt: Date;
      delivery: Delivery;
      snapshot: MatchSnapshot;
      wsBallEvent: WsBallEvent;
      overSettlement: OverSettlementSignal | null;
      inningsCompleted: InningsCompletedSignal | null;
      matchCompleted: MatchCompletedSignal | null;
    };

function resolveTeamsForCode(
  teams: { home: Team; away: Team },
  battingTeamCode: string,
): { battingTeam: Team; bowlingTeam: Team } {
  if (battingTeamCode === teams.home.code) {
    return { battingTeam: teams.home, bowlingTeam: teams.away };
  }
  if (battingTeamCode === teams.away.code) {
    return { battingTeam: teams.away, bowlingTeam: teams.home };
  }
  throw new Error(`Unknown batting team code "${battingTeamCode}"`);
}

function hydrateInningsEngineState(
  row: typeof innings.$inferSelect,
  teams: { home: Team; away: Team },
  activeOverDeliveries: Array<typeof deliveries.$inferSelect>,
): InningsEngineState {
  const { battingTeam, bowlingTeam } = resolveTeamsForCode(teams, row.battingTeamCode);

  const thisOver: OverBallChip[] = activeOverDeliveries.map((d) => ({
    seq: d.seq,
    outcomeCode: d.outcomeCode,
    runsTotal: d.runsTotal,
    legalBall: d.legalBall,
    isWicket: d.isWicket,
    isBoundary: d.isBoundary,
  }));

  let currentOverTotalRuns = 0;
  let currentOverBowlerRuns = 0;
  let currentOverWickets = 0;

  for (const d of activeOverDeliveries) {
    currentOverTotalRuns += d.runsTotal;
    if (d.extraType !== 'bye' && d.extraType !== 'leg_bye') {
      currentOverBowlerRuns += d.runsTotal;
    }
    if (d.isWicket) {
      currentOverWickets += 1;
    }
  }

  return {
    edition: row.edition,
    inningsNumber: row.inningsNumber === 2 ? 2 : 1,
    battingTeam,
    bowlingTeam,
    runs: row.runs,
    wickets: row.wickets,
    legalBalls: row.legalBalls,
    totalDeliveries: row.totalDeliveries,
    extrasWide: row.extrasWide,
    extrasNoBall: row.extrasNoBall,
    extrasBye: row.extrasBye,
    extrasLegBye: row.extrasLegBye,
    targetRuns: row.targetRuns,
    status: row.status,
    strikerId: row.strikerId,
    nonStrikerId: row.nonStrikerId,
    bowlerId: row.bowlerId,
    freeHit: row.freeHit,
    scorecard: row.scorecard,
    thisOver,
    currentOverTotalRuns,
    currentOverBowlerRuns,
    currentOverWickets,
  };
}

/**
 * Serialized, single-transaction delivery writer shared by both the always-running
 * simulator worker and admin POST /api/matches/:id/simulate.
 *
 * Guarantees:
 * - Row-level PostgreSQL FOR UPDATE lock on matches(id) prevents concurrent writers
 *   from advancing the same tick or allocating conflicting seq numbers.
 * - Persisted next_due_at guard prevents duplicate workers from double-advancing.
 * - Atomically inserts delivery, updates innings + matches snapshot/lastSeq/nextDueAt,
 *   enqueues idempotent commentary job + event_outbox record, and invokes Phase 06 hooks.
 */
export async function advanceMatchDelivery(
  db: AppDatabase,
  options: AdvanceMatchDeliveryOptions,
): Promise<AdvanceMatchDeliveryResult> {
  const now = options.now ?? new Date();
  const nowIso = now.toISOString();

  return db.transaction(async (tx) => {
    const lockedRows = await tx
      .select()
      .from(matches)
      .where(eq(matches.id, options.matchId))
      .for('update');

    const matchRow = lockedRows[0];
    if (!matchRow) {
      return { status: 'not_found', matchId: options.matchId };
    }

    if (
      options.respectDueTime &&
      matchRow.nextDueAt &&
      matchRow.nextDueAt.getTime() > now.getTime()
    ) {
      return {
        status: 'not_due',
        matchId: matchRow.id,
        edition: matchRow.currentEdition,
        innings: matchRow.currentInnings,
        lastSeq: matchRow.lastSeq,
        nextDueAt: matchRow.nextDueAt,
      };
    }

    let activeEdition = matchRow.currentEdition;
    let activeInningsNumber: 1 | 2 = matchRow.currentInnings === 2 ? 2 : 1;
    let activeInningsState: InningsEngineState;
    let firstInningsSummary: InningsScoreSummary | null = matchRow.snapshot.firstInningsSummary;

    if (matchRow.status === 'completed') {
      if (!matchRow.isSimulation) {
        throw new AppError('CONFLICT', `Match "${matchRow.id}" is already completed.`);
      }

      // Loop seamlessly into the next simulation edition without resetting seq!
      activeEdition = matchRow.currentEdition + 1;
      activeInningsNumber = 1;
      firstInningsSummary = null;

      const homeBatsFirst = activeEdition % 2 === 1;
      const battingTeam = homeBatsFirst ? matchRow.teams.home : matchRow.teams.away;
      const bowlingTeam = homeBatsFirst ? matchRow.teams.away : matchRow.teams.home;

      activeInningsState = createInitialInningsState({
        edition: activeEdition,
        inningsNumber: 1,
        battingTeam,
        bowlingTeam,
        targetRuns: null,
      });

      await tx
        .insert(matchEditions)
        .values({
          matchId: matchRow.id,
          edition: activeEdition,
          status: 'live',
          tossWinner: battingTeam.code,
          tossDecision: 'bat',
          startSeq: matchRow.lastSeq,
          startedAt: now,
        })
        .onConflictDoNothing({ target: [matchEditions.matchId, matchEditions.edition] });

      await tx
        .insert(innings)
        .values({
          matchId: matchRow.id,
          edition: activeEdition,
          inningsNumber: 1,
          battingTeamCode: battingTeam.code,
          bowlingTeamCode: bowlingTeam.code,
          runs: 0,
          wickets: 0,
          legalBalls: 0,
          totalDeliveries: 0,
          extrasWide: 0,
          extrasNoBall: 0,
          extrasBye: 0,
          extrasLegBye: 0,
          targetRuns: null,
          status: 'live',
          strikerId: activeInningsState.strikerId,
          nonStrikerId: activeInningsState.nonStrikerId,
          bowlerId: activeInningsState.bowlerId,
          freeHit: false,
          scorecard: activeInningsState.scorecard,
          startedAt: now,
        })
        .onConflictDoNothing({
          target: [innings.matchId, innings.edition, innings.inningsNumber],
        });
    } else if (matchRow.status === 'innings_break' && matchRow.currentInnings === 1) {
      // Roll over cleanly from completed Innings 1 to live Innings 2
      const [inn1Row] = await tx
        .select()
        .from(innings)
        .where(
          and(
            eq(innings.matchId, matchRow.id),
            eq(innings.edition, activeEdition),
            eq(innings.inningsNumber, 1),
          ),
        )
        .limit(1);

      if (!inn1Row) {
        throw new AppError('INTERNAL_ERROR', 'Missing first innings state for rollover.');
      }

      const hydratedInn1 = hydrateInningsEngineState(inn1Row, matchRow.teams, []);
      firstInningsSummary = buildInningsScoreSummary(hydratedInn1, matchRow.oversLimit);
      const targetRuns = inn1Row.runs + 1;
      activeInningsNumber = 2;

      const [existingInn2] = await tx
        .select()
        .from(innings)
        .where(
          and(
            eq(innings.matchId, matchRow.id),
            eq(innings.edition, activeEdition),
            eq(innings.inningsNumber, 2),
          ),
        )
        .limit(1);

      if (existingInn2) {
        activeInningsState = hydrateInningsEngineState(existingInn2, matchRow.teams, []);
      } else {
        const { battingTeam: inn1Bat, bowlingTeam: inn1Bowl } = resolveTeamsForCode(
          matchRow.teams,
          inn1Row.battingTeamCode,
        );
        activeInningsState = createInitialInningsState({
          edition: activeEdition,
          inningsNumber: 2,
          battingTeam: inn1Bowl,
          bowlingTeam: inn1Bat,
          targetRuns,
        });

        await tx.insert(innings).values({
          matchId: matchRow.id,
          edition: activeEdition,
          inningsNumber: 2,
          battingTeamCode: activeInningsState.battingTeam.code,
          bowlingTeamCode: activeInningsState.bowlingTeam.code,
          runs: 0,
          wickets: 0,
          legalBalls: 0,
          totalDeliveries: 0,
          extrasWide: 0,
          extrasNoBall: 0,
          extrasBye: 0,
          extrasLegBye: 0,
          targetRuns,
          status: 'live',
          strikerId: activeInningsState.strikerId,
          nonStrikerId: activeInningsState.nonStrikerId,
          bowlerId: activeInningsState.bowlerId,
          freeHit: false,
          scorecard: activeInningsState.scorecard,
          startedAt: now,
        });
      }
    } else {
      // Active live innings: load only the single innings row + active over's deliveries (O(1))
      const [activeInnRow] = await tx
        .select()
        .from(innings)
        .where(
          and(
            eq(innings.matchId, matchRow.id),
            eq(innings.edition, activeEdition),
            eq(innings.inningsNumber, activeInningsNumber),
          ),
        )
        .limit(1);

      if (!activeInnRow) {
        throw new AppError('INTERNAL_ERROR', 'Missing active innings row.');
      }

      const activeOverNumber = Math.floor(activeInnRow.legalBalls / BALLS_PER_OVER) + 1;
      const activeOverDeliveries = await tx
        .select()
        .from(deliveries)
        .where(
          and(
            eq(deliveries.matchId, matchRow.id),
            eq(deliveries.edition, activeEdition),
            eq(deliveries.innings, activeInningsNumber),
            eq(deliveries.over, activeOverNumber),
          ),
        )
        .orderBy(asc(deliveries.seq));

      activeInningsState = hydrateInningsEngineState(
        activeInnRow,
        matchRow.teams,
        activeOverDeliveries,
      );

      if (activeInningsNumber === 2 && !firstInningsSummary) {
        const [inn1Row] = await tx
          .select()
          .from(innings)
          .where(
            and(
              eq(innings.matchId, matchRow.id),
              eq(innings.edition, activeEdition),
              eq(innings.inningsNumber, 1),
            ),
          )
          .limit(1);
        if (inn1Row) {
          firstInningsSummary = buildInningsScoreSummary(
            hydrateInningsEngineState(inn1Row, matchRow.teams, []),
            matchRow.oversLimit,
          );
        }
      }
    }

    const engineState: MatchEngineState = {
      matchId: matchRow.id,
      title: matchRow.title,
      oversLimit: matchRow.oversLimit,
      edition: activeEdition,
      status: 'live',
      lastSeq: matchRow.lastSeq,
      homeTeam: matchRow.teams.home,
      awayTeam: matchRow.teams.away,
      firstInningsSummary,
      innings: activeInningsState,
    };

    const nextSeq = matchRow.lastSeq + 1;
    const deliveryInput =
      options.overrideOutcome ??
      generateSeededDelivery(engineState, matchRow.simulatorSeed, nextSeq);

    const reduced = applyDelivery(engineState, deliveryInput, nextSeq, nowIso);
    const nextInn = reduced.nextState.innings;
    const nextDueAt = new Date(now.getTime() + options.intervalMs);

    // 1. Insert immutable delivery record
    const [insertedDelivery] = await tx
      .insert(deliveries)
      .values({
        matchId: matchRow.id,
        seq: reduced.delivery.seq,
        edition: reduced.delivery.edition,
        innings: reduced.delivery.innings,
        over: reduced.delivery.over,
        ballInOver: reduced.delivery.ballInOver,
        deliveryInOver: reduced.delivery.deliveryInOver,
        legalBall: reduced.delivery.legalBall,
        strikerId: reduced.delivery.strikerId,
        nonStrikerId: reduced.delivery.nonStrikerId,
        bowlerId: reduced.delivery.bowlerId,
        runsBat: reduced.delivery.outcome.runsBat,
        runsExtra: reduced.delivery.outcome.runsExtra,
        runsTotal: reduced.delivery.outcome.runsTotal,
        extraType: reduced.delivery.outcome.extraType,
        isWicket: reduced.delivery.outcome.isWicket,
        wicketType: reduced.delivery.outcome.wicketType,
        dismissedPlayerId: reduced.delivery.outcome.dismissedPlayerId,
        isBoundary: reduced.delivery.outcome.isBoundary,
        boundaryType: reduced.delivery.outcome.boundaryType,
        isFreeHit: reduced.delivery.outcome.isFreeHit,
        outcomeCode: reduced.delivery.outcome.outcomeCode,
        commentaryText: reduced.delivery.commentaryText,
        commentarySource: reduced.delivery.commentarySource,
        snapshot: reduced.delivery.snapshot,
        createdAt: now,
      })
      .returning();

    if (!insertedDelivery) {
      throw new AppError('INTERNAL_ERROR', 'Failed to persist committed delivery.');
    }

    // 2. Update active innings state
    await tx
      .update(innings)
      .set({
        runs: nextInn.runs,
        wickets: nextInn.wickets,
        legalBalls: nextInn.legalBalls,
        totalDeliveries: nextInn.totalDeliveries,
        extrasWide: nextInn.extrasWide,
        extrasNoBall: nextInn.extrasNoBall,
        extrasBye: nextInn.extrasBye,
        extrasLegBye: nextInn.extrasLegBye,
        status: nextInn.status,
        strikerId: nextInn.strikerId,
        nonStrikerId: nextInn.nonStrikerId,
        bowlerId: nextInn.bowlerId,
        freeHit: nextInn.freeHit,
        scorecard: nextInn.scorecard,
        completedAt: nextInn.status === 'completed' ? now : null,
      })
      .where(
        and(
          eq(innings.matchId, matchRow.id),
          eq(innings.edition, activeEdition),
          eq(innings.inningsNumber, activeInningsNumber),
        ),
      );

    // 3. Pre-create Innings 2 row when Innings 1 completes
    if (reduced.inningsCompleted && reduced.inningsCompleted.innings === 1) {
      const targetRuns = reduced.inningsCompleted.targetForNextInnings ?? nextInn.runs + 1;
      const inn2Initial = createInitialInningsState({
        edition: activeEdition,
        inningsNumber: 2,
        battingTeam: nextInn.bowlingTeam,
        bowlingTeam: nextInn.battingTeam,
        targetRuns,
      });

      await tx
        .insert(innings)
        .values({
          matchId: matchRow.id,
          edition: activeEdition,
          inningsNumber: 2,
          battingTeamCode: inn2Initial.battingTeam.code,
          bowlingTeamCode: inn2Initial.bowlingTeam.code,
          runs: 0,
          wickets: 0,
          legalBalls: 0,
          totalDeliveries: 0,
          extrasWide: 0,
          extrasNoBall: 0,
          extrasBye: 0,
          extrasLegBye: 0,
          targetRuns,
          status: 'live',
          strikerId: inn2Initial.strikerId,
          nonStrikerId: inn2Initial.nonStrikerId,
          bowlerId: inn2Initial.bowlerId,
          freeHit: false,
          scorecard: inn2Initial.scorecard,
          startedAt: now,
        })
        .onConflictDoNothing({
          target: [innings.matchId, innings.edition, innings.inningsNumber],
        });
    }

    // 4. Mark edition completed if match ended
    if (reduced.matchCompleted) {
      await tx
        .update(matchEditions)
        .set({
          status: 'completed',
          endSeq: nextSeq,
          winnerTeamCode: reduced.matchCompleted.winnerTeamCode,
          resultSummary: reduced.matchCompleted.resultSummary,
          completedAt: now,
        })
        .where(
          and(eq(matchEditions.matchId, matchRow.id), eq(matchEditions.edition, activeEdition)),
        );
    }

    // 5. Transactionally update matches with latest committed seq, snapshot, and next_due_at
    await tx
      .update(matches)
      .set({
        status: reduced.nextState.status,
        currentEdition: activeEdition,
        currentInnings: activeInningsNumber,
        lastSeq: nextSeq,
        snapshot: reduced.delivery.snapshot,
        nextDueAt,
        updatedAt: now,
      })
      .where(eq(matches.id, matchRow.id));

    // 6. Enqueue idempotent durable commentary job keyed by (match_id, seq) with structured facts only
    await tx
      .insert(commentaryJobs)
      .values({
        matchId: matchRow.id,
        seq: nextSeq,
        status: 'pending',
        payload: {
          matchId: matchRow.id,
          seq: nextSeq,
          edition: activeEdition,
          innings: activeInningsNumber,
          over: reduced.delivery.over,
          ballInOver: reduced.delivery.ballInOver,
          legalBall: reduced.delivery.legalBall,
          strikerId: reduced.delivery.strikerId,
          nonStrikerId: reduced.delivery.nonStrikerId,
          bowlerId: reduced.delivery.bowlerId,
          outcome: reduced.delivery.outcome,
          score: reduced.delivery.snapshot.score,
          target: reduced.delivery.snapshot.target,
        },
        nextAttemptAt: now,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing({ target: [commentaryJobs.matchId, commentaryJobs.seq] });

    // 7. Write transactional outbox event for post-commit WebSocket / Redis fan-out
    const wsBallEvent = WsBallEventSchema.parse({
      type: 'ball',
      matchId: matchRow.id,
      seq: nextSeq,
      edition: activeEdition,
      innings: activeInningsNumber,
      over: reduced.delivery.over,
      ballInOver: reduced.delivery.ballInOver,
      deliveryInOver: reduced.delivery.deliveryInOver,
      legalBall: reduced.delivery.legalBall,
      outcome: reduced.delivery.outcome,
      commentaryText: reduced.delivery.commentaryText,
      commentarySource: reduced.delivery.commentarySource,
      snapshot: reduced.delivery.snapshot,
      serverTime: nowIso,
    });

    await tx
      .insert(eventOutbox)
      .values({
        matchId: matchRow.id,
        eventType: 'ball',
        seq: nextSeq,
        dedupeKey: `ball:${matchRow.id}:${nextSeq}`,
        payload: wsBallEvent as unknown as Record<string, unknown>,
        createdAt: now,
      })
      .onConflictDoNothing({ target: eventOutbox.dedupeKey });

    // 8. Settle / void Phase 06 predictions atomically inside the over-ending transaction,
    //    then invoke any caller-supplied lifecycle hooks.
    if (reduced.overSettlement) {
      await settleOverPredictionsTx(tx, reduced.overSettlement, now);
      if (options.hooks?.onOverSettlement) {
        await options.hooks.onOverSettlement(tx, reduced.overSettlement);
      }
    }
    if (reduced.inningsCompleted) {
      await voidUnopenedInningsPredictionsTx(tx, reduced.inningsCompleted, now);
      if (options.hooks?.onInningsCompleted) {
        await options.hooks.onInningsCompleted(tx, reduced.inningsCompleted);
      }
    }
    if (reduced.matchCompleted && options.hooks?.onMatchCompleted) {
      await options.hooks.onMatchCompleted(tx, reduced.matchCompleted);
    }

    const delivery = DeliverySchema.parse({
      id: insertedDelivery.id,
      matchId: insertedDelivery.matchId,
      seq: insertedDelivery.seq,
      edition: insertedDelivery.edition,
      innings: insertedDelivery.innings,
      over: insertedDelivery.over,
      ballInOver: insertedDelivery.ballInOver,
      deliveryInOver: insertedDelivery.deliveryInOver,
      legalBall: insertedDelivery.legalBall,
      strikerId: insertedDelivery.strikerId,
      nonStrikerId: insertedDelivery.nonStrikerId,
      bowlerId: insertedDelivery.bowlerId,
      outcome: reduced.delivery.outcome,
      commentaryText: insertedDelivery.commentaryText,
      commentarySource: insertedDelivery.commentarySource,
      snapshot: reduced.delivery.snapshot,
      createdAt: insertedDelivery.createdAt.toISOString(),
    });

    return {
      status: 'advanced',
      matchId: matchRow.id,
      edition: activeEdition,
      innings: activeInningsNumber,
      lastSeq: nextSeq,
      nextDueAt,
      delivery,
      snapshot: reduced.delivery.snapshot,
      wsBallEvent,
      overSettlement: reduced.overSettlement,
      inningsCompleted: reduced.inningsCompleted,
      matchCompleted: reduced.matchCompleted,
    };
  });
}

/**
 * Immediate post-commit dispatch path: broadcasts directly to any local hub, publishes to Redis
 * for remote hubs, and marks the durable outbox row published asynchronously without blocking scoring.
 */
export async function dispatchCommittedBallEvent(params: {
  db: AppDatabase;
  event: WsBallEvent;
  publisher?: RealtimePublisher;
  localBroadcast?: (matchId: string, event: WsBallEvent) => void;
}): Promise<void> {
  const { db, event, publisher, localBroadcast } = params;
  // Local fast path first (0ms latency for clients connected to the originating hub)
  if (localBroadcast) {
    localBroadcast(event.matchId, event);
  }

  let published = Boolean(localBroadcast);
  if (publisher) {
    const redisPublished = await publisher.publish(event.matchId, event);
    published = published || redisPublished;
  }

  if (published) {
    const dedupeKey = `ball:${event.matchId}:${event.seq}`;
    try {
      await db
        .update(eventOutbox)
        .set({ publishedAt: new Date() })
        .where(eq(eventOutbox.dedupeKey, dedupeKey));
    } catch {
      // Best-effort outbox mark; Phase 10 retry dispatcher tolerates duplicates via dedupeKey + seq dedup.
    }
  }
}
