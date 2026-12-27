import { describe, expect, it } from 'vitest';
import { AUSTRALIA_XI, DEMO_MATCH_ID, DEMO_MATCH_TITLE, INDIA_XI } from '../db/demoFixture.js';
import {
  applyDelivery,
  createInitialInningsState,
  isDismissalLegal,
  reconstructEditionSnapshot,
  startNextEditionState,
  startSecondInningsState,
  type DeliveryInput,
  type MatchEngineState,
} from './cricketReducer.js';
import { generateSeededDelivery } from './deliveryGenerator.js';

function createFreshState(oversLimit: number = 20): MatchEngineState {
  return {
    matchId: DEMO_MATCH_ID,
    title: DEMO_MATCH_TITLE,
    oversLimit,
    edition: 1,
    status: 'live',
    lastSeq: 0,
    homeTeam: INDIA_XI,
    awayTeam: AUSTRALIA_XI,
    firstInningsSummary: null,
    innings: createInitialInningsState({
      edition: 1,
      inningsNumber: 1,
      battingTeam: INDIA_XI,
      bowlingTeam: AUSTRALIA_XI,
      targetRuns: null,
    }),
  };
}

describe('Phase 03 · Pure Cricket Scoring Reducer (hand-calculated)', () => {
  it('scores dots, singles, and boundaries with exact strike rotation, overs, and CRR', () => {
    let state = createFreshState();
    const initialStriker = state.innings.strikerId; // ind-rohit
    const initialNonStriker = state.innings.nonStrikerId; // ind-jaiswal

    // Ball 1: dot ball
    const r1 = applyDelivery(
      state,
      { runsBat: 0, runsExtra: 0, extraType: 'none', isWicket: false },
      1,
    );
    state = r1.nextState;
    expect(r1.delivery.snapshot.score).toMatchObject({
      runs: 0,
      wickets: 0,
      legalBalls: 1,
      oversDisplay: '0.1',
    });
    expect(r1.delivery.snapshot.crr).toBe(0);
    expect(state.innings.strikerId).toBe(initialStriker);
    expect(r1.delivery.snapshot.batters[0]).toMatchObject({
      playerId: initialStriker,
      runs: 0,
      balls: 1,
      onStrike: true,
    });

    // Ball 2: single -> strike swaps!
    const r2 = applyDelivery(
      state,
      { runsBat: 1, runsExtra: 0, extraType: 'none', isWicket: false },
      2,
    );
    state = r2.nextState;
    expect(r2.delivery.snapshot.score).toMatchObject({
      runs: 1,
      legalBalls: 2,
      oversDisplay: '0.2',
    });
    expect(r2.delivery.snapshot.crr).toBe(3); // 6 * 1 / 2 = 3.00
    expect(state.innings.strikerId).toBe(initialNonStriker);
    expect(state.innings.nonStrikerId).toBe(initialStriker);

    // Ball 3: FOUR off Jaiswal's bat -> strike stays with Jaiswal
    const r3 = applyDelivery(
      state,
      { runsBat: 4, runsExtra: 0, extraType: 'none', isWicket: false },
      3,
    );
    state = r3.nextState;
    expect(r3.delivery.outcome).toMatchObject({
      isBoundary: true,
      boundaryType: '4',
      outcomeCode: '4',
    });
    expect(r3.delivery.snapshot.score.runs).toBe(5);
    expect(r3.delivery.snapshot.crr).toBe(10); // 6 * 5 / 3 = 10.00
    expect(state.innings.strikerId).toBe(initialNonStriker);
    expect(r3.delivery.snapshot.batters[0]).toMatchObject({
      playerId: initialNonStriker,
      runs: 4,
      balls: 1,
      fours: 1,
      sixes: 0,
      strikeRate: 400,
    });

    // Ball 4: SIX off Jaiswal's bat
    const r4 = applyDelivery(
      state,
      { runsBat: 6, runsExtra: 0, extraType: 'none', isWicket: false },
      4,
    );
    state = r4.nextState;
    expect(r4.delivery.outcome).toMatchObject({
      isBoundary: true,
      boundaryType: '6',
      outcomeCode: '6',
    });
    expect(r4.delivery.snapshot.score).toMatchObject({
      runs: 11,
      legalBalls: 4,
      oversDisplay: '0.4',
    });
    expect(r4.delivery.snapshot.crr).toBe(16.5); // 6 * 11 / 4 = 16.50
  });

  it('handles wide without advancing legal balls or batter balls and guards CRR at 0 legal balls', () => {
    let state = createFreshState();
    const striker = state.innings.strikerId;

    // Standard wide (1 extra) on delivery 1 of over 1
    const r1 = applyDelivery(
      state,
      { runsBat: 0, runsExtra: 1, extraType: 'wide', isWicket: false },
      1,
    );
    state = r1.nextState;
    expect(r1.delivery.legalBall).toBe(false);
    expect(r1.delivery.over).toBe(1);
    expect(r1.delivery.ballInOver).toBe(0);
    expect(r1.delivery.deliveryInOver).toBe(1);
    expect(r1.delivery.outcome.outcomeCode).toBe('Wd');
    expect(r1.delivery.snapshot.score).toMatchObject({
      runs: 1,
      legalBalls: 0,
      oversDisplay: '0.0',
      deliveriesInCurrentOver: 1,
    });
    // Zero-ball guard keeps CRR at 0
    expect(r1.delivery.snapshot.crr).toBe(0);
    // Over 1 is now closed for prediction because first delivery (a wide) was bowled!
    expect(r1.delivery.snapshot.nextPrediction).toMatchObject({
      open: true,
      innings: 1,
      over: 2,
    });
    // Batter balls faced remains 0; bowler runsConceded = 1, legalBalls = 0
    expect(r1.delivery.snapshot.batters[0]?.balls).toBe(0);
    expect(r1.delivery.snapshot.bowler).toMatchObject({ legalBalls: 0, runsConceded: 1 });
    expect(state.innings.strikerId).toBe(striker);

    // Wide + 1 additional run (total 2 extras) swaps strike
    const r2 = applyDelivery(
      state,
      { runsBat: 0, runsExtra: 2, extraType: 'wide', isWicket: false },
      2,
    );
    state = r2.nextState;
    expect(r2.delivery.snapshot.score.runs).toBe(3);
    expect(r2.delivery.snapshot.score.legalBalls).toBe(0);
    expect(state.innings.strikerId).not.toBe(striker);
    expect(state.innings.extrasWide).toBe(3);
  });

  it('handles no-ball, free hit carryover on wide, dismissal restrictions on free hit, and free hit reset', () => {
    let state = createFreshState();

    // No-ball + 4 off the bat -> 5 runs total, legalBalls still 0, batter faced 1 ball & scored 4, freeHit = true
    const nb = applyDelivery(
      state,
      { runsBat: 4, runsExtra: 1, extraType: 'no_ball', isWicket: false },
      1,
    );
    state = nb.nextState;
    expect(nb.delivery.legalBall).toBe(false);
    expect(nb.delivery.outcome).toMatchObject({
      runsBat: 4,
      runsExtra: 1,
      runsTotal: 5,
      isBoundary: true,
      boundaryType: '4',
      outcomeCode: 'Nb+4',
    });
    expect(nb.delivery.snapshot.score).toMatchObject({
      runs: 5,
      legalBalls: 0,
      oversDisplay: '0.0',
    });
    expect(nb.delivery.snapshot.freeHit).toBe(true);
    expect(nb.delivery.snapshot.batters[0]).toMatchObject({ runs: 4, balls: 1, fours: 1 });
    expect(nb.delivery.snapshot.bowler).toMatchObject({ legalBalls: 0, runsConceded: 5 });

    // Bowled / caught / lbw / stumped are ILLEGAL on a free hit
    for (const illegalType of ['bowled', 'caught', 'lbw', 'stumped'] as const) {
      expect(isDismissalLegal(illegalType, 'none', true)).toBe(false);
      expect(() =>
        applyDelivery(
          state,
          { runsBat: 0, runsExtra: 0, extraType: 'none', isWicket: true, wicketType: illegalType },
          2,
        ),
      ).toThrow(/Illegal dismissal/);
    }

    // Wide on a free hit carries freeHit = true to the next delivery
    const wideOnFreeHit = applyDelivery(
      state,
      { runsBat: 0, runsExtra: 1, extraType: 'wide', isWicket: false },
      2,
    );
    state = wideOnFreeHit.nextState;
    expect(wideOnFreeHit.delivery.outcome.isFreeHit).toBe(true);
    expect(wideOnFreeHit.delivery.snapshot.freeHit).toBe(true);

    // Run-out IS legal on a free hit, clears freeHit on legal ball, and does NOT credit bowler with wicket
    const runOutOnFreeHit = applyDelivery(
      state,
      {
        runsBat: 0,
        runsExtra: 0,
        extraType: 'none',
        isWicket: true,
        wicketType: 'run_out',
        dismissedEnd: 'striker',
      },
      3,
    );
    state = runOutOnFreeHit.nextState;
    expect(runOutOnFreeHit.delivery.outcome.isFreeHit).toBe(true);
    expect(runOutOnFreeHit.delivery.snapshot.freeHit).toBe(false);
    expect(runOutOnFreeHit.delivery.snapshot.score).toMatchObject({ wickets: 1, legalBalls: 1 });
    expect(runOutOnFreeHit.delivery.snapshot.bowler.wickets).toBe(0);
  });

  it('handles byes and leg-byes without charging bowler runs and counts maidens accurately', () => {
    let state = createFreshState();
    const openingBowler = state.innings.bowlerId;

    // 1 bye on ball 1 -> legalBalls = 1, team runs = 1, batter runs = 0 (balls = 1), bowler runsConceded = 0, strike swaps
    const byeRes = applyDelivery(
      state,
      { runsBat: 0, runsExtra: 1, extraType: 'bye', isWicket: false },
      1,
    );
    state = byeRes.nextState;
    expect(byeRes.delivery.outcome.outcomeCode).toBe('1b');
    expect(byeRes.delivery.snapshot.score).toMatchObject({ runs: 1, legalBalls: 1 });
    expect(byeRes.delivery.snapshot.bowler).toMatchObject({ legalBalls: 1, runsConceded: 0 });
    expect(state.innings.extrasBye).toBe(1);
    expect(state.innings.strikerId).toBe('ind-jaiswal');

    // 5 dot balls to finish over 1 -> bowler conceded 0 bowler-runs across 6 legal balls => 1 maiden!
    // Actual over runs for prediction settlement = 1 (includes the bye!).
    let lastRes = byeRes;
    for (let seq = 2; seq <= 6; seq++) {
      lastRes = applyDelivery(
        state,
        { runsBat: 0, runsExtra: 0, extraType: 'none', isWicket: false },
        seq,
      );
      state = lastRes.nextState;
    }

    const bowlerRow = state.innings.scorecard.bowling.find((b) => b.playerId === openingBowler);
    expect(bowlerRow).toMatchObject({ legalBalls: 6, runsConceded: 0, maidens: 1 });
    expect(lastRes.overSettlement).toMatchObject({
      over: 1,
      actualRuns: 1,
      legalBallsInOver: 6,
      completedNaturally: true,
    });
  });

  it('handles wickets (bowled, stumped on wide) and brings in next batter in order', () => {
    let state = createFreshState();

    // Bowled on ball 1 -> Rohit out, Virat Kohli (#3) comes in on strike, bowler gets 1 wicket
    const w1 = applyDelivery(
      state,
      { runsBat: 0, runsExtra: 0, extraType: 'none', isWicket: true, wicketType: 'bowled' },
      1,
    );
    state = w1.nextState;
    expect(state.innings.wickets).toBe(1);
    expect(state.innings.strikerId).toBe('ind-kohli');
    expect(w1.delivery.snapshot.bowler.wickets).toBe(1);
    expect(state.innings.scorecard.fallOfWickets).toHaveLength(1);

    // Stumped off a wide -> legal dismissal! Wickets = 2, legalBalls stays 1, Suryakumar (#4) enters, bowler gets 2nd wicket
    const w2 = applyDelivery(
      state,
      { runsBat: 0, runsExtra: 1, extraType: 'wide', isWicket: true, wicketType: 'stumped' },
      2,
    );
    state = w2.nextState;
    expect(w2.delivery.legalBall).toBe(false);
    expect(w2.delivery.outcome.outcomeCode).toBe('W+Wd');
    expect(state.innings.wickets).toBe(2);
    expect(state.innings.legalBalls).toBe(1);
    expect(state.innings.strikerId).toBe('ind-suryakumar');
    expect(w2.delivery.snapshot.bowler.wickets).toBe(2);
  });

  it('keeps the striker on strike when an over ends on an odd run and rotates the bowler', () => {
    let state = createFreshState();
    const openingStriker = state.innings.strikerId; // ind-rohit
    const openingBowler = state.innings.bowlerId; // aus-starc

    // 5 dot balls: Rohit stays on strike
    for (let seq = 1; seq <= 5; seq++) {
      state = applyDelivery(
        state,
        { runsBat: 0, runsExtra: 0, extraType: 'none', isWicket: false },
        seq,
      ).nextState;
    }
    expect(state.innings.strikerId).toBe(openingStriker);

    // Ball 6: 1 single -> cross on single + cross on end-of-over => Rohit STAYS on strike for over 2!
    const ball6 = applyDelivery(
      state,
      { runsBat: 1, runsExtra: 0, extraType: 'none', isWicket: false },
      6,
    );
    state = ball6.nextState;
    expect(state.innings.strikerId).toBe(openingStriker);
    expect(state.innings.bowlerId).not.toBe(openingBowler);
    expect(ball6.delivery.snapshot.score).toMatchObject({
      runs: 1,
      legalBalls: 6,
      oversDisplay: '1.0',
      currentOver: 2,
      deliveriesInCurrentOver: 0,
    });
    expect(ball6.delivery.snapshot.thisOver).toEqual([]);
    expect(ball6.delivery.snapshot.nextPrediction).toMatchObject({
      open: true,
      innings: 1,
      over: 2,
    });
  });

  it('handles innings rollover on 10 wickets, early chase win, and tie cleanly', () => {
    // 1. All-out (10 wickets) in Innings 1 -> innings_break with target = runs + 1
    let state = createFreshState(2); // 2-over mini match for compact hand-calculation
    let seq = 0;

    // 4 runs on ball 1, then 10 wickets
    seq += 1;
    state = applyDelivery(
      state,
      { runsBat: 4, runsExtra: 0, extraType: 'none', isWicket: false },
      seq,
    ).nextState;

    let lastRes;
    for (let w = 0; w < 10; w++) {
      seq += 1;
      lastRes = applyDelivery(
        state,
        { runsBat: 0, runsExtra: 0, extraType: 'none', isWicket: true, wicketType: 'bowled' },
        seq,
      );
      state = lastRes.nextState;
    }

    expect(state.status).toBe('innings_break');
    expect(lastRes!.inningsCompleted).toMatchObject({
      innings: 1,
      runs: 4,
      wickets: 10,
      targetForNextInnings: 5,
    });
    // Mid-over all out emits completedNaturally = false so Phase 06 can void partial over predictions
    expect(lastRes!.overSettlement?.completedNaturally).toBe(false);
    expect(lastRes!.delivery.snapshot.target).toBe(5);
    expect(lastRes!.delivery.snapshot.runsNeeded).toBe(5);
    expect(lastRes!.delivery.snapshot.nextPrediction).toMatchObject({
      open: true,
      innings: 2,
      over: 1,
    });

    // 2. Chase won early on ball 1 of Innings 2 with a SIX (target 5 -> 6/0 in 0.1 ov)
    let chaseState = startSecondInningsState(state);
    const winningBall = applyDelivery(
      chaseState,
      { runsBat: 6, runsExtra: 0, extraType: 'none', isWicket: false },
      seq + 1,
    );
    chaseState = winningBall.nextState;
    expect(chaseState.status).toBe('completed');
    expect(winningBall.matchCompleted).toMatchObject({
      winnerTeamCode: 'AUS',
      isTie: false,
    });
    expect(winningBall.delivery.snapshot.resultText).toContain('Australia won by 10 wickets');
    expect(winningBall.delivery.snapshot.nextPrediction).toMatchObject({
      open: false,
      closedReason: 'match_completed',
    });

    // 3. Exact tie scenario (Innings 2 ends on 4 runs = target - 1 after 2 full overs / 12 balls)
    let tieState = startSecondInningsState(state);
    let tieSeq = seq;
    tieSeq += 1;
    tieState = applyDelivery(
      tieState,
      { runsBat: 4, runsExtra: 0, extraType: 'none', isWicket: false },
      tieSeq,
    ).nextState;
    let tieFinal;
    for (let b = 2; b <= 12; b++) {
      tieSeq += 1;
      tieFinal = applyDelivery(
        tieState,
        { runsBat: 0, runsExtra: 0, extraType: 'none', isWicket: false },
        tieSeq,
      );
      tieState = tieFinal.nextState;
    }
    expect(tieState.status).toBe('completed');
    expect(tieFinal!.matchCompleted).toMatchObject({
      isTie: true,
      winnerTeamCode: null,
    });
    expect(tieFinal!.delivery.snapshot.resultText).toContain('Match tied');

    // 4. Next edition increments edition to 2 without resetting seq!
    const { nextState: ed2State } = startNextEditionState(chaseState);
    expect(ed2State.edition).toBe(2);
    expect(ed2State.lastSeq).toBe(chaseState.lastSeq);
    expect(ed2State.innings.battingTeam.code).toBe('AUS');
  });

  it('reconstructs the exact snapshot from seeded delivery history across a full 20-over T20 match', () => {
    let state = createFreshState(20);
    let seq = 0;
    const history: Array<{
      seq: number;
      innings: number;
      strikerId: string;
      nonStrikerId: string;
      outcome: ReturnType<typeof applyDelivery>['delivery']['outcome'];
      createdAt: string;
    }> = [];
    let finalSnapshot = null;

    while (state.status !== 'completed') {
      if (state.status === 'innings_break') {
        state = startSecondInningsState(state);
      }
      seq += 1;
      const input: DeliveryInput = generateSeededDelivery(state, 202601, seq);
      const nowIso = new Date(Date.UTC(2026, 11, 27, 0, 0, seq)).toISOString();
      const reduced = applyDelivery(state, input, seq, nowIso);
      state = reduced.nextState;
      finalSnapshot = reduced.delivery.snapshot;
      history.push({
        seq: reduced.delivery.seq,
        innings: reduced.delivery.innings,
        strikerId: reduced.delivery.strikerId,
        nonStrikerId: reduced.delivery.nonStrikerId,
        outcome: reduced.delivery.outcome,
        createdAt: nowIso,
      });
    }

    expect(history.length).toBeGreaterThan(100);
    const reconstructed = reconstructEditionSnapshot({
      matchId: DEMO_MATCH_ID,
      title: DEMO_MATCH_TITLE,
      oversLimit: 20,
      edition: 1,
      startSeq: 0,
      homeTeam: INDIA_XI,
      awayTeam: AUSTRALIA_XI,
      battingFirstCode: 'IND',
      deliveries: history,
    });

    expect(reconstructed.snapshot).toEqual(finalSnapshot);
  });
});
