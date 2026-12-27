import { describe, expect, it } from 'vitest';
import { buildLastLegalBallsRecap, buildMissedRecap, type RecapBallInput } from './recap';

function fakeDelivery(overrides: Partial<RecapBallInput> & { seq: number }): RecapBallInput {
  const { seq, ...rest } = overrides;
  return {
    seq,
    edition: 1,
    innings: 1,
    over: 1,
    ballInOver: ((seq - 1) % 6) + 1,
    legalBall: true,
    outcome: {
      runsBat: 1,
      runsExtra: 0,
      runsTotal: 1,
      extraType: 'none',
      isWicket: false,
      wicketType: null,
      dismissedPlayerId: null,
      isBoundary: false,
      boundaryType: null,
      isFreeHit: false,
      outcomeCode: '1',
    },
    commentaryText: `Ball #${seq}`,
    battingTeamCode: 'IND',
    ...rest,
  };
}

describe('buildMissedRecap & buildLastLegalBallsRecap', () => {
  it('computes exact deliveries vs legal balls, boundaries, wickets, zero-run gaps, and splits innings transitions', () => {
    const dots = [
      fakeDelivery({
        seq: 2,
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
      }),
      fakeDelivery({
        seq: 3,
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
      }),
    ];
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
    expect(recap!.segments[1]!.innings).toBe(2);
    expect(recap!.segments[1]!.runs).toBe(6);
  });

  it('Issue 1 regression: buildLastLegalBallsRecap handles 12+1w, 12+2nb, only 5 legal available, and 2 newer balls arriving mid-flight', () => {
    // 1. 12 legal + 1 wide inside the interval (plus 3 earlier balls that must be excluded)
    const seqsWithWide: RecapBallInput[] = [];
    for (let s = 1; s <= 16; s += 1) {
      if (s === 10) {
        seqsWithWide.push(
          fakeDelivery({
            seq: s,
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
        );
      } else {
        seqsWithWide.push(
          fakeDelivery({
            seq: s,
            snapshot: { battingTeamCode: 'IND', score: { oversDisplay: '2.3' } },
          }),
        );
      }
    }

    const rWide = buildLastLegalBallsRecap(seqsWithWide, {
      edition: 1,
      innings: 1,
      endSeq: 16,
      maxLegalBalls: 12,
    });
    expect(rWide).not.toBeNull();
    expect(rWide!.totalLegalBalls).toBe(12);
    expect(rWide!.totalDeliveries).toBe(13); // 12 legal + 1 wide
    expect(rWide!.totalRuns).toBe(13); // 12 singles + 1 wide
    expect(rWide!.fromSeq).toBe(3);
    expect(rWide!.toSeq).toBe(16);
    expect(rWide!.endingOversDisplay).toBe('2.3');

    // 2. 12 legal + 2 no-balls (seqs 21..36, no-balls at 28 and 33)
    const seqsWithNoBalls: RecapBallInput[] = [];
    for (let s = 21; s <= 36; s += 1) {
      if (s === 28 || s === 33) {
        seqsWithNoBalls.push(
          fakeDelivery({
            seq: s,
            legalBall: false,
            outcome: {
              runsBat: 1,
              runsExtra: 1,
              runsTotal: 2,
              extraType: 'no_ball',
              isWicket: false,
              wicketType: null,
              dismissedPlayerId: null,
              isBoundary: false,
              boundaryType: null,
              isFreeHit: false,
              outcomeCode: '1+Nb',
            },
          }),
        );
      } else {
        seqsWithNoBalls.push(fakeDelivery({ seq: s }));
      }
    }
    const rNoBalls = buildLastLegalBallsRecap(seqsWithNoBalls, {
      edition: 1,
      innings: 1,
      endSeq: 36,
      maxLegalBalls: 12,
    });
    expect(rNoBalls!.totalLegalBalls).toBe(12);
    expect(rNoBalls!.totalDeliveries).toBe(14); // 12 legal + 2 no-balls
    expect(rNoBalls!.totalRuns).toBe(16); // 12*1 + 2*2
    expect(rNoBalls!.toSeq).toBe(36);

    // 3. Only 5 legal available (+ 1 wide)
    const onlyFive = [
      fakeDelivery({ seq: 1 }),
      fakeDelivery({ seq: 2 }),
      fakeDelivery({
        seq: 3,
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
      fakeDelivery({ seq: 4 }),
      fakeDelivery({ seq: 5 }),
      fakeDelivery({
        seq: 6,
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
    ];
    const rFive = buildLastLegalBallsRecap(onlyFive, {
      edition: 1,
      innings: 1,
      endSeq: 6,
      maxLegalBalls: 12,
      endingOversDisplay: '0.5',
    });
    expect(rFive!.totalLegalBalls).toBe(5);
    expect(rFive!.totalDeliveries).toBe(6);
    expect(rFive!.totalRuns).toBe(5); // 4 singles + 1 wide + 0 on wicket
    expect(rFive!.totalWickets).toBe(1);
    expect(rFive!.endingOversDisplay).toBe('0.5');

    // 4. Two more legal balls arrive while request is in flight (seq 17 & 18 > frozen endSeq 16)
    const delayedPayload = [
      ...seqsWithWide,
      fakeDelivery({
        seq: 17,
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
      fakeDelivery({
        seq: 18,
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
    ];
    const rFrozen = buildLastLegalBallsRecap(delayedPayload, {
      edition: 1,
      innings: 1,
      endSeq: 16,
      maxLegalBalls: 12,
    });
    expect(rFrozen!.toSeq).toBe(16);
    expect(rFrozen!.totalLegalBalls).toBe(12);
    expect(rFrozen!.totalDeliveries).toBe(13);
    expect(rFrozen!.totalRuns).toBe(13);
  });
});
