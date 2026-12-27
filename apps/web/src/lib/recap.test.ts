import { describe, expect, it } from 'vitest';
import type { Delivery } from '@krikbuzz/shared';
import { buildMissedRecap } from './recap';

function fakeDelivery(overrides: Partial<Delivery> & { seq: number }): Delivery {
  const { seq, ...rest } = overrides;
  return {
    id: `00000000-0000-0000-0000-${String(seq).padStart(12, '0')}`,
    matchId: 'demo',
    seq,
    edition: 1,
    innings: 1,
    over: 1,
    ballInOver: Math.min(6, seq),
    deliveryInOver: seq,
    legalBall: true,
    strikerId: 'ind-1',
    nonStrikerId: 'ind-2',
    bowlerId: 'aus-8',
    outcome: {
      runsBat: 0,
      runsExtra: 0,
      runsTotal: 0,
      extraType: 'none',
      isWicket: false,
      wicketType: null,
      dismissedPlayerId: null,
      isBoundary: false,
      boundaryType: null,
      isFreeHit: false,
      outcomeCode: '0',
    },
    commentaryText: `Ball #${seq}`,
    commentarySource: 'deterministic',
    snapshot: {
      matchId: 'demo',
      edition: 1,
      status: 'live',
      innings: 1,
      battingTeamCode: 'IND',
      bowlingTeamCode: 'AUS',
      score: { runs: 0, wickets: 0, legalBalls: seq, oversDisplay: `0.${seq}`, currentOver: 1, deliveriesInCurrentOver: seq },
      crr: 0,
      rrr: null,
      target: null,
      ballsRemaining: 120 - seq,
      freeHit: false,
      firstInningsSummary: null,
      batters: [],
      bowler: { playerId: 'aus-8', name: 'M. Starc', overs: '0.1', maidens: 0, runsConceded: 0, wickets: 0, economy: 0 },
      thisOver: [],
      lastDeliveryOutcome: '0',
      situationText: 'Live',
      resultText: null,
      nextPrediction: { open: true, edition: 1, innings: 1, over: 2, buckets: ['0-5', '6-10', '11+'], locksAt: 'Ov 2', legalBallsUntilOverStarts: 5, closedReason: null },
      updatedAt: new Date().toISOString(),
    },
    createdAt: new Date().toISOString(),
    ...rest,
  };
}

describe('buildMissedRecap', () => {
  it('computes exact deliveries vs legal balls, boundaries, wickets, zero-run gaps, and splits innings transitions', () => {
    // Zero-run gap
    const dots = [fakeDelivery({ seq: 2 }), fakeDelivery({ seq: 3 })];
    const zeroRecap = buildMissedRecap(dots, 1);
    expect(zeroRecap).not.toBeNull();
    expect(zeroRecap!.totalDeliveries).toBe(2);
    expect(zeroRecap!.totalLegalBalls).toBe(2);
    expect(zeroRecap!.totalRuns).toBe(0);
    expect(zeroRecap!.totalWickets).toBe(0);

    // Mixed gap with wide (non-legal), boundary, wicket, and innings 1 -> 2 transition
    const mixed = [
      fakeDelivery({
        seq: 11,
        legalBall: false,
        outcome: { runsBat: 0, runsExtra: 1, runsTotal: 1, extraType: 'wide', isWicket: false, wicketType: null, dismissedPlayerId: null, isBoundary: false, boundaryType: null, isFreeHit: false, outcomeCode: '1Wd' },
      }),
      fakeDelivery({
        seq: 12,
        outcome: { runsBat: 4, runsExtra: 0, runsTotal: 4, extraType: 'none', isWicket: false, wicketType: null, dismissedPlayerId: null, isBoundary: true, boundaryType: '4', isFreeHit: false, outcomeCode: '4' },
      }),
      fakeDelivery({
        seq: 13,
        outcome: { runsBat: 0, runsExtra: 0, runsTotal: 0, extraType: 'none', isWicket: true, wicketType: 'bowled', dismissedPlayerId: 'ind-1', isBoundary: false, boundaryType: null, isFreeHit: false, outcomeCode: 'W' },
      }),
      fakeDelivery({
        seq: 14,
        innings: 2,
        outcome: { runsBat: 6, runsExtra: 0, runsTotal: 6, extraType: 'none', isWicket: false, wicketType: null, dismissedPlayerId: null, isBoundary: true, boundaryType: '6', isFreeHit: false, outcomeCode: '6' },
      }),
    ];

    const recap = buildMissedRecap(mixed, 10);
    expect(recap).not.toBeNull();
    expect(recap!.totalDeliveries).toBe(4);
    expect(recap!.totalLegalBalls).toBe(3);
    expect(recap!.totalRuns).toBe(11);
    expect(recap!.totalWickets).toBe(1);
    expect(recap!.segments).toHaveLength(2);
    expect(recap!.segments[0]!.innings).toBe(1);
    expect(recap!.segments[0]!.runs).toBe(5);
    expect(recap!.segments[0]!.moments).toHaveLength(2);
    expect(recap!.segments[1]!.innings).toBe(2);
    expect(recap!.segments[1]!.runs).toBe(6);
    expect(recap!.segments[1]!.moments).toHaveLength(1);
  });
});
