import { describe, expect, it } from 'vitest';
import type { MatchScorecardResponse, MatchSummary } from '@krikbuzz/shared';
import { buildAnalysisViewModel } from '../components/AnalysisPanel';
import {
  advanceLiveCursor,
  createInitialScorecardSyncState,
  hasPendingFutureScorecard,
  receiveScorecardResponse,
} from './analysisSync';

function makeScorecard(params: {
  edition: number;
  lastSeq: number;
  innings1Runs: number;
  innings2Runs?: number;
  innings2LegalBalls?: number;
  innings2Wickets?: number;
  innings2Overs?: Array<{ over: number; runs: number; wickets: number; legalBalls: number }>;
}): MatchScorecardResponse {
  const innings: MatchScorecardResponse['innings'] = [
    {
      inningsNumber: 1,
      battingTeamCode: 'AUS',
      bowlingTeamCode: 'IND',
      runs: params.innings1Runs,
      wickets: 1,
      legalBalls: 120,
      oversDisplay: '20.0',
      targetRuns: null,
      status: 'completed',
      strikerId: 'aus-1',
      nonStrikerId: 'aus-2',
      bowlerId: 'ind-8',
      extras: { wide: 2, noBall: 0, bye: 0, legBye: 0, total: 2 },
      batting: [],
      bowling: [],
      fallOfWickets: [],
      overs: Array.from({ length: 20 }, (_, i) => ({
        over: i + 1,
        runs: i === 0 ? params.innings1Runs - 19 * 9 : 9,
        wickets: i === 3 ? 1 : 0,
        legalBalls: 6,
        bowlerId: 'ind-8',
      })),
    },
  ];

  if (params.innings2Runs !== undefined && params.innings2LegalBalls !== undefined) {
    const completedOvers = Math.floor(params.innings2LegalBalls / 6);
    const remBalls = params.innings2LegalBalls % 6;
    innings.push({
      inningsNumber: 2,
      battingTeamCode: 'IND',
      bowlingTeamCode: 'AUS',
      runs: params.innings2Runs,
      wickets: params.innings2Wickets ?? 1,
      legalBalls: params.innings2LegalBalls,
      oversDisplay: `${completedOvers}.${remBalls}`,
      targetRuns: params.innings1Runs + 1,
      status: 'live',
      strikerId: 'ind-1',
      nonStrikerId: 'ind-2',
      bowlerId: 'aus-8',
      extras: { wide: 1, noBall: 0, bye: 0, legBye: 0, total: 1 },
      batting: [],
      bowling: [],
      fallOfWickets: [],
      overs: (params.innings2Overs ?? []).map((o) => ({ ...o, bowlerId: 'aus-8' })),
    });
  }

  return {
    matchId: 'demo',
    edition: params.edition,
    lastSeq: params.lastSeq,
    innings,
  };
}

function makeLiveMatch(
  edition: number,
  lastSeq: number,
  runs: number,
  legalBalls: number,
): MatchSummary {
  const completedOvers = Math.floor(legalBalls / 6);
  const remBalls = legalBalls % 6;
  return {
    id: 'demo',
    slug: 'ind-vs-aus',
    title: 'India vs Australia',
    format: 'T20',
    status: 'live',
    isSimulation: true,
    simulationLabel: 'T20 Simulation',
    oversLimit: 20,
    venue: { name: 'Wankhede', city: 'Mumbai', country: 'India' },
    teams: {
      home: { code: 'IND', name: 'India' },
      away: { code: 'AUS', name: 'Australia' },
    } as MatchSummary['teams'],
    currentEdition: edition,
    currentInnings: 2,
    lastSeq,
    nextPrediction: {
      open: true,
      edition,
      innings: 2,
      over: completedOvers + 2,
      buckets: ['0-5', '6-10', '11+'],
      locksAt: 'Locks soon',
      legalBallsUntilOverStarts: 6 - remBalls,
      closedReason: null,
    },
    snapshot: {
      matchId: 'demo',
      edition,
      lastSeq,
      innings: 2,
      status: 'live',
      battingTeamCode: 'IND',
      bowlingTeamCode: 'AUS',
      score: {
        innings: 2,
        battingTeamCode: 'IND',
        bowlingTeamCode: 'AUS',
        runs,
        wickets: 1,
        legalBalls,
        oversDisplay: `${completedOvers}.${remBalls}`,
        completedOvers,
        ballsInCurrentOver: remBalls,
        currentOver: completedOvers + 1,
        deliveriesInCurrentOver: remBalls,
        status: 'live',
      },
      firstInningsSummary: null,
      target: 184,
      runsNeeded: 184 - runs,
      ballsRemaining: 120 - legalBalls,
      crr: 10,
      rrr: 9,
      freeHit: false,
      batters: [],
      bowler: {
        playerId: 'aus-8',
        name: 'M. Starc',
        shortName: 'M. Starc',
        overs: '1.0',
        legalBalls: 6,
        maidens: 0,
        runsConceded: 8,
        wickets: 1,
        economy: 8,
      },
      thisOver: [],
      lastDeliveryOutcome: '1',
      situationText: 'Live chase',
      resultText: null,
      nextPrediction: {
        open: true,
        edition,
        innings: 2,
        over: completedOvers + 2,
        buckets: ['0-5', '6-10', '11+'],
        locksAt: 'Locks soon',
        legalBallsUntilOverStarts: 6 - remBalls,
        closedReason: null,
      },
      updatedAt: '2026-12-28T00:00:00.000Z',
    },
    updatedAt: '2026-12-28T00:00:00.000Z',
  };
}

describe('Issue 1 · Keep Analysis from showing a future ball', () => {
  const fiveCompletedOvers = [
    { over: 1, runs: 10, wickets: 0, legalBalls: 6 },
    { over: 2, runs: 10, wickets: 1, legalBalls: 6 },
    { over: 3, runs: 10, wickets: 0, legalBalls: 6 },
    { over: 4, runs: 10, wickets: 0, legalBalls: 6 },
    { over: 5, runs: 12, wickets: 0, legalBalls: 6 },
  ];

  it('buffers a REST scorecard ahead of the WS cursor (54/1 at 5.2 while live is 53/1 at 5.1) and promotes it only when WS ball arrives', () => {
    const sc5_1 = makeScorecard({
      edition: 8,
      lastSeq: 151,
      innings1Runs: 183,
      innings2Runs: 53,
      innings2LegalBalls: 31, // 5.1
      innings2Overs: fiveCompletedOvers,
    });
    const sc5_2 = makeScorecard({
      edition: 8,
      lastSeq: 152,
      innings1Runs: 183,
      innings2Runs: 54,
      innings2LegalBalls: 32, // 5.2
      innings2Overs: fiveCompletedOvers,
    });

    // Live cursor is at seq 151 (53/1 at 5.1)
    let sync = createInitialScorecardSyncState(sc5_1, {
      matchId: 'demo',
      edition: 8,
      lastSeq: 151,
    });
    expect(sync.visible?.lastSeq).toBe(151);

    // REST overtakes WS: seq 152 (54/1 at 5.2) arrives while live is still at seq 151!
    sync = receiveScorecardResponse(sync, sc5_2, { matchId: 'demo', edition: 8, lastSeq: 151 });
    expect(sync.visible?.lastSeq).toBe(151);
    expect(sync.visible?.innings[1]?.runs).toBe(53);
    expect(sync.bufferedFuture?.lastSeq).toBe(152);
    expect(hasPendingFutureScorecard(sync, { matchId: 'demo', edition: 8, lastSeq: 151 })).toBe(
      true,
    );

    // Chart view model strictly shows 53/1 (5.1), never future 54/1!
    const vmBefore = buildAnalysisViewModel(
      sync.visible!.innings[1]!,
      makeLiveMatch(8, 151, 53, 31),
      sync.visible!.lastSeq,
    );
    expect(vmBefore.totalRuns).toBe(53);
    expect(vmBefore.oversDisplay).toBe('5.1');
    expect(vmBefore.isLagging).toBe(false);
    expect(vmBefore.chartSummaryText).toContain('53/1');

    // Now WS ball seq 152 (54/1 at 5.2) commits -> buffered scorecard promotes immediately!
    sync = advanceLiveCursor(sync, { matchId: 'demo', edition: 8, lastSeq: 152 });
    expect(sync.visible?.lastSeq).toBe(152);
    expect(sync.bufferedFuture).toBeNull();

    const vmAfter = buildAnalysisViewModel(
      sync.visible!.innings[1]!,
      makeLiveMatch(8, 152, 54, 32),
      sync.visible!.lastSeq,
    );
    expect(vmAfter.totalRuns).toBe(54);
    expect(vmAfter.oversDisplay).toBe('5.2');
    expect(vmAfter.chartSummaryText).toContain('54/1');
  });

  it('handles a wide/no-ball (same over label 5.1, seq 151 -> 152), out-of-order late responses, disconnect replay, and both innings switches', () => {
    const sc5_1 = makeScorecard({
      edition: 8,
      lastSeq: 151,
      innings1Runs: 183,
      innings2Runs: 53,
      innings2LegalBalls: 31, // 5.1
      innings2Overs: fiveCompletedOvers,
    });
    // Wide delivery: still 5.1 overs (31 legal balls), runs become 54, seq becomes 152!
    const sc5_1Wide = makeScorecard({
      edition: 8,
      lastSeq: 152,
      innings1Runs: 183,
      innings2Runs: 54,
      innings2LegalBalls: 31, // still 5.1!
      innings2Overs: fiveCompletedOvers,
    });

    let sync = createInitialScorecardSyncState(sc5_1, {
      matchId: 'demo',
      edition: 8,
      lastSeq: 151,
    });
    // REST returns wide at seq 152 before WS seq 152 -> must buffer even though over label is identical ("5.1")!
    sync = receiveScorecardResponse(sync, sc5_1Wide, { matchId: 'demo', edition: 8, lastSeq: 151 });
    expect(sync.visible?.innings[1]?.runs).toBe(53);
    expect(sync.bufferedFuture?.lastSeq).toBe(152);

    // WS/replay catches up to seq 152 -> wide promoted!
    sync = advanceLiveCursor(sync, { matchId: 'demo', edition: 8, lastSeq: 152 });
    expect(sync.visible?.innings[1]?.runs).toBe(54);

    // Late out-of-order response for seq 151 arrives afterwards -> MUST NOT overwrite seq 152!
    sync = receiveScorecardResponse(sync, sc5_1, { matchId: 'demo', edition: 8, lastSeq: 152 });
    expect(sync.visible?.lastSeq).toBe(152);
    expect(sync.visible?.innings[1]?.runs).toBe(54);

    // Deliberately selecting earlier Innings 1 while Innings 2 is live at seq 155 must NEVER mark Innings 1 as lagging!
    const liveAt155 = makeLiveMatch(8, 155, 64, 38);
    const inn1Vm = buildAnalysisViewModel(
      sync.visible!.innings[0]!,
      liveAt155,
      sync.visible!.lastSeq,
    );
    expect(inn1Vm.isLagging).toBe(false);
    expect(inn1Vm.totalRuns).toBe(183);
    expect(inn1Vm.oversDisplay).toBe('20.0');

    // Switching back to active Innings 2 while scorecard is at 152 and live is at 155 honestly discloses lag (updating…)
    const inn2LagVm = buildAnalysisViewModel(
      sync.visible!.innings[1]!,
      liveAt155,
      sync.visible!.lastSeq,
    );
    expect(inn2LagVm.isLagging).toBe(true);
    expect(inn2LagVm.totalRuns).toBe(54);
    expect(inn2LagVm.oversDisplay).toBe('5.1');

    // Edition rollover (Edition 8 -> Edition 9) clears stale prior-edition visible chart cleanly
    sync = advanceLiveCursor(sync, { matchId: 'demo', edition: 9, lastSeq: 300 });
    expect(sync.visible).toBeNull();
  });
});
