import type { DeliveryOutcome } from '@krikbuzz/shared';

export interface RecapBallInput {
  seq: number;
  edition: number;
  innings: number;
  over: number;
  ballInOver: number;
  legalBall: boolean;
  outcome: DeliveryOutcome;
  commentaryText: string;
  snapshot?: {
    battingTeamCode: string;
    score?: { oversDisplay: string };
  };
  battingTeamCode?: string;
}

export interface RecapMoment {
  seq: number;
  edition: number;
  innings: number;
  overLabel: string;
  kind: 'wicket' | 'six' | 'four';
  outcomeCode: string;
  summary: string;
}

export interface RecapSegment {
  edition: number;
  innings: number;
  battingTeamCode: string;
  deliveriesCount: number;
  legalBalls: number;
  runs: number;
  wickets: number;
  fours: number;
  sixes: number;
  startSeq: number;
  endSeq: number;
  moments: RecapMoment[];
}

export interface MissedRecap {
  fromSeq: number;
  toSeq: number;
  totalDeliveries: number;
  totalLegalBalls: number;
  totalRuns: number;
  totalWickets: number;
  endingOversDisplay: string | null;
  segments: RecapSegment[];
  mode: 'missed' | 'manual_last_12';
}

function summarizeSelectedBalls(
  orderedBalls: RecapBallInput[],
  fromSeq: number,
  mode: 'missed' | 'manual_last_12',
  fallbackEndingOvers: string | null = null,
): MissedRecap | null {
  if (orderedBalls.length === 0) {
    return null;
  }

  const segments: RecapSegment[] = [];
  for (const ball of orderedBalls) {
    let current = segments[segments.length - 1];
    if (!current || current.edition !== ball.edition || current.innings !== ball.innings) {
      current = {
        edition: ball.edition,
        innings: ball.innings,
        battingTeamCode: ball.snapshot?.battingTeamCode ?? ball.battingTeamCode ?? 'LIVE',
        deliveriesCount: 0,
        legalBalls: 0,
        runs: 0,
        wickets: 0,
        fours: 0,
        sixes: 0,
        startSeq: ball.seq,
        endSeq: ball.seq,
        moments: [],
      };
      segments.push(current);
    }

    current.deliveriesCount += 1;
    if (ball.legalBall) {
      current.legalBalls += 1;
    }
    current.runs += ball.outcome.runsTotal;
    if (ball.outcome.isWicket) {
      current.wickets += 1;
    }
    if (ball.outcome.boundaryType === '4') {
      current.fours += 1;
    }
    if (ball.outcome.boundaryType === '6') {
      current.sixes += 1;
    }
    current.endSeq = ball.seq;

    if (ball.outcome.isWicket || ball.outcome.isBoundary) {
      current.moments.push({
        seq: ball.seq,
        edition: ball.edition,
        innings: ball.innings,
        overLabel: ball.legalBall
          ? `${ball.over - 1}.${ball.ballInOver}`
          : `Over ${ball.over} extra`,
        kind: ball.outcome.isWicket ? 'wicket' : ball.outcome.boundaryType === '6' ? 'six' : 'four',
        outcomeCode: ball.outcome.outcomeCode,
        summary: ball.commentaryText,
      });
    }
  }

  const lastBall = orderedBalls[orderedBalls.length - 1]!;
  const endingOversDisplay = lastBall.snapshot?.score?.oversDisplay ?? fallbackEndingOvers;

  return {
    fromSeq,
    toSeq: lastBall.seq,
    totalDeliveries: orderedBalls.length,
    totalLegalBalls: segments.reduce((s, seg) => s + seg.legalBalls, 0),
    totalRuns: segments.reduce((s, seg) => s + seg.runs, 0),
    totalWickets: segments.reduce((s, seg) => s + seg.wickets, 0),
    endingOversDisplay,
    segments,
    mode,
  };
}

/**
 * Pure calculator for the "What did I miss?" signature feature (real missed interval).
 * Computed strictly from (fromSeq, latest] — splits across innings/editions.
 */
export function buildMissedRecap(
  balls: RecapBallInput[],
  fromSeq: number,
  mode: 'missed' | 'manual_last_12' = 'missed',
): MissedRecap | null {
  const missed = [...balls].filter((b) => b.seq > fromSeq).sort((a, b) => a.seq - b.seq);
  return summarizeSelectedBalls(missed, fromSeq, mode);
}

export interface LastLegalBallsRecapOptions {
  edition: number;
  innings: number;
  /** Inclusive frozen upper cursor captured at click time; deliveries with seq > endSeq are ignored. */
  endSeq: number;
  maxLegalBalls?: number;
  endingOversDisplay?: string | null;
}

/**
 * Deterministic manual snapshot selector: "Last 12 legal balls".
 *
 * Semantics:
 * - Scopes strictly to (edition, innings) and seq <= endSeq (frozen at click time).
 * - Walks backwards from endSeq collecting deliveries until maxLegalBalls (default 12)
 *   legal balls are collected (or start of innings is reached).
 * - Retains all extras (wides / no-balls) inside the interval and counts their runs.
 * - Never moves if additional balls arrive while the network request is in flight.
 */
export function buildLastLegalBallsRecap(
  balls: RecapBallInput[],
  options: LastLegalBallsRecapOptions,
): MissedRecap | null {
  const maxLegal = options.maxLegalBalls ?? 12;
  const scoped = [...balls]
    .filter(
      (b) =>
        b.edition === options.edition && b.innings === options.innings && b.seq <= options.endSeq,
    )
    .sort((a, b) => a.seq - b.seq);

  if (scoped.length === 0) {
    return null;
  }

  const pickedReversed: RecapBallInput[] = [];
  let legalCount = 0;

  for (let i = scoped.length - 1; i >= 0; i -= 1) {
    const ball = scoped[i]!;
    pickedReversed.push(ball);
    if (ball.legalBall) {
      legalCount += 1;
      if (legalCount >= maxLegal) {
        break;
      }
    }
  }

  const selected = pickedReversed.reverse();
  const fromSeq = Math.max(0, selected[0]!.seq - 1);
  return summarizeSelectedBalls(
    selected,
    fromSeq,
    'manual_last_12',
    options.endingOversDisplay ?? null,
  );
}
