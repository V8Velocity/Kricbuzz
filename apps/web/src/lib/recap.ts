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
  snapshot?: { battingTeamCode: string };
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
  segments: RecapSegment[];
  mode: 'missed' | 'manual_last_12';
}

/**
 * Pure calculator for the "What did I miss?" signature feature.
 *
 * Guarantees:
 * - Computed strictly from the exact missed interval (fromSeq, toSeq] — never hard-coded.
 * - Distinguishes total deliveries (including wides/no-balls) from legal balls.
 * - Splits segments cleanly whenever an absence crosses an innings or edition boundary.
 * - Produces tappable moments for every missed wicket, four, and six.
 */
export function buildMissedRecap(
  balls: RecapBallInput[],
  fromSeq: number,
  mode: 'missed' | 'manual_last_12' = 'missed',
): MissedRecap | null {
  const missed = [...balls]
    .filter((b) => b.seq > fromSeq)
    .sort((a, b) => a.seq - b.seq);

  if (missed.length === 0) {
    return null;
  }

  const segments: RecapSegment[] = [];
  for (const ball of missed) {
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
        overLabel: `${ball.over}.${ball.ballInOver}`,
        kind: ball.outcome.isWicket ? 'wicket' : ball.outcome.boundaryType === '6' ? 'six' : 'four',
        outcomeCode: ball.outcome.outcomeCode,
        summary: ball.commentaryText,
      });
    }
  }

  return {
    fromSeq,
    toSeq: missed[missed.length - 1]!.seq,
    totalDeliveries: missed.length,
    totalLegalBalls: segments.reduce((s, seg) => s + seg.legalBalls, 0),
    totalRuns: segments.reduce((s, seg) => s + seg.runs, 0),
    totalWickets: segments.reduce((s, seg) => s + seg.wickets, 0),
    segments,
    mode,
  };
}
