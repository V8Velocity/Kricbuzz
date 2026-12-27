import { describe, expect, it } from 'vitest';
import { buildMissedRecap, type RecapBallInput } from './recap';

function fakeDelivery(overrides: Partial<RecapBallInput> & { seq: number }): RecapBallInput {
  const { seq, ...rest } = overrides;
  return {
    seq,
    edition: 1,
    innings: 1,
    over: 1,
    ballInOver: Math.min(6, seq),
    legalBall: true,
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
    battingTeamCode: 'IND',
    ...rest,
  };
}

describe('buildMissedRecap', () => {
  it('computes exact deliveries vs legal balls, boundaries, wickets, zero-run gaps, and splits innings transitions', () => {
    const dots = [fakeDelivery({ seq: 2 }), fakeDelivery({ seq: 3 })];
    const zeroRecap = buildMissedRecap(dots, 1);
    expect(zeroRecap).not.toBeNull();
    expect(zeroRecap!.totalDeliveries).toBe(2);
    expect(zeroRecap!.totalLegalBalls).toBe(2);
    expect(zeroRecap!.totalRuns).toBe(0);
    expect(zeroRecap!.totalWickets).toBe(0);

    const mixed = [
      fakeDelivery({
        seq: 11,
        legalBall: false,
        outcome: {
          runsBat: 0,
          runsExtra: 1,
          runsTotal: 1,
          extraType: 'wide',
          isWicket: false,
          wicketType: null,
          dismissedPlayerId: null,
          isBoundary: false,
          boundaryType: null,
          isFreeHit: false,
          outcomeCode: '1Wd',
        },
      }),
      fakeDelivery({
        seq: 12,
        outcome: {
          runsBat: 4,
          runsExtra: 0,
          runsTotal: 4,
          extraType: 'none',
          isWicket: false,
          wicketType: null,
          dismissedPlayerId: null,
          isBoundary: true,
          boundaryType: '4',
          isFreeHit: false,
          outcomeCode: '4',
        },
      }),
      fakeDelivery({
        seq: 13,
        outcome: {
          runsBat: 0,
          runsExtra: 0,
          runsTotal: 0,
          extraType: 'none',
          isWicket: true,
          wicketType: 'bowled',
          dismissedPlayerId: 'ind-1',
          isBoundary: false,
          boundaryType: null,
          isFreeHit: false,
          outcomeCode: 'W',
        },
      }),
      fakeDelivery({
        seq: 14,
        innings: 2,
        battingTeamCode: 'AUS',
        outcome: {
          runsBat: 6,
          runsExtra: 0,
          runsTotal: 6,
          extraType: 'none',
          isWicket: false,
          wicketType: null,
          dismissedPlayerId: null,
          isBoundary: true,
          boundaryType: '6',
          isFreeHit: false,
          outcomeCode: '6',
        },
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
