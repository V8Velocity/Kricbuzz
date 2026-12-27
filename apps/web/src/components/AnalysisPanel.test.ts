import { describe, expect, it } from 'vitest';
import type { InningsScorecardDetail, MatchSummary } from '@krikbuzz/shared';
import {
  buildAnalysisViewModel,
  buildOverChartPoints,
  computePhaseBreakdown,
} from './AnalysisPanel';

function makeInnings(): InningsScorecardDetail {
  return {
    inningsNumber: 1,
    battingTeamCode: 'IND',
    bowlingTeamCode: 'AUS',
    runs: 64,
    wickets: 2,
    legalBalls: 44,
    oversDisplay: '7.2',
    targetRuns: null,
    status: 'live',
    strikerId: 'ind-kohli',
    nonStrikerId: 'ind-suryakumar',
    bowlerId: 'aus-zampa',
    extras: { wide: 2, noBall: 0, bye: 1, legBye: 0, total: 3 },
    batting: [],
    bowling: [],
    fallOfWickets: [],
    overs: [
      { over: 1, runs: 8, wickets: 0, legalBalls: 6, bowlerId: 'aus-starc' },
      { over: 2, runs: 4, wickets: 1, legalBalls: 6, bowlerId: 'aus-hazlewood' },
      { over: 3, runs: 14, wickets: 0, legalBalls: 6, bowlerId: 'aus-starc' },
      { over: 4, runs: 9, wickets: 0, legalBalls: 6, bowlerId: 'aus-cummins' },
      { over: 5, runs: 12, wickets: 1, legalBalls: 6, bowlerId: 'aus-hazlewood' },
      { over: 6, runs: 7, wickets: 0, legalBalls: 6, bowlerId: 'aus-cummins' },
      { over: 7, runs: 5, wickets: 0, legalBalls: 6, bowlerId: 'aus-zampa' },
    ],
  };
}

function makeMatchForPartialOver(): MatchSummary {
  return {
    id: 'demo',
    slug: 'ind-vs-aus-t20-demo',
    title: 'India vs Australia',
    format: 'T20',
    status: 'live',
    isSimulation: true,
    simulationLabel: 'T20 Simulation',
    oversLimit: 20,
    venue: { name: 'Wankhede Stadium', city: 'Mumbai', country: 'India' },
    teams: {
      home: {
        code: 'IND',
        name: 'India',
        shortName: 'IND',
        primaryColor: '#1D63ED',
        accentColor: '#FF9933',
        players: [],
      } as unknown as MatchSummary['teams']['home'],
      away: {
        code: 'AUS',
        name: 'Australia',
        shortName: 'AUS',
        primaryColor: '#F5C400',
        accentColor: '#006A4E',
        players: [],
      } as unknown as MatchSummary['teams']['away'],
    },
    currentEdition: 1,
    currentInnings: 1,
    lastSeq: 44,
    nextPrediction: {
      open: true,
      edition: 1,
      innings: 1,
      over: 9,
      buckets: ['0-5', '6-10', '11+'],
      locksAt: 'Locks on first delivery of over 9',
      legalBallsUntilOverStarts: 4,
      closedReason: null,
    },
    snapshot: {
      matchId: 'demo',
      lastSeq: 44,
      edition: 1,
      innings: 1,
      status: 'live',
      battingTeamCode: 'IND',
      bowlingTeamCode: 'AUS',
      score: {
        innings: 1,
        battingTeamCode: 'IND',
        bowlingTeamCode: 'AUS',
        runs: 64,
        wickets: 2,
        legalBalls: 44,
        oversDisplay: '7.2',
        completedOvers: 7,
        ballsInCurrentOver: 2,
        currentOver: 8,
        deliveriesInCurrentOver: 2,
        status: 'live',
      },
      firstInningsSummary: null,
      target: null,
      runsNeeded: null,
      ballsRemaining: 76,
      crr: 8.73,
      rrr: null,
      freeHit: false,
      batters: [],
      bowler: {
        playerId: 'aus-zampa',
        name: 'Adam Zampa',
        shortName: 'A. Zampa',
        overs: '1.2',
        legalBalls: 8,
        maidens: 0,
        runsConceded: 10,
        wickets: 0,
        economy: 7.5,
      },
      thisOver: [
        {
          seq: 43,
          outcomeCode: '4',
          runsTotal: 4,
          legalBall: true,
          isWicket: false,
          isBoundary: true,
        },
        {
          seq: 44,
          outcomeCode: '1',
          runsTotal: 1,
          legalBall: true,
          isWicket: false,
          isBoundary: false,
        },
      ],
      lastDeliveryOutcome: '1',
      situationText: 'Live',
      resultText: null,
      nextPrediction: {
        open: true,
        edition: 1,
        innings: 1,
        over: 9,
        buckets: ['0-5', '6-10', '11+'],
        locksAt: 'Locks on first delivery of over 9',
        legalBallsUntilOverStarts: 4,
        closedReason: null,
      },
      updatedAt: '2026-12-27T00:00:00.000Z',
    },
    updatedAt: '2026-12-27T00:00:00.000Z',
  };
}

describe('AnalysisPanel chart & phase calculations', () => {
  it('combines completed persisted overs with the live partial over and summarizes phases', () => {
    const points = buildOverChartPoints(makeInnings(), makeMatchForPartialOver());
    expect(points).toHaveLength(8);
    expect(points[7]).toEqual({
      over: 8,
      runs: 5,
      wickets: 0,
      legalBalls: 2,
      isLivePartial: true,
    });

    const phases = computePhaseBreakdown(points);
    expect(phases).toEqual([
      {
        label: 'Powerplay (1–6)',
        oversCount: 6,
        legalBalls: 36,
        oversDisplay: '6.0',
        runs: 54,
        wickets: 2,
        runRate: 9,
      },
      {
        label: 'Middle (7–15)',
        oversCount: 2,
        legalBalls: 8,
        oversDisplay: '1.2',
        runs: 10,
        wickets: 0,
        runRate: 7.5,
      },
      {
        label: 'Death (16–20)',
        oversCount: 0,
        legalBalls: 0,
        oversDisplay: '0.0',
        runs: 0,
        wickets: 0,
        runRate: null,
      },
    ]);
  });

  it('A2 regression: computes phase overs and run rate from legal balls only (6.0+wide, 7.5, 8.2, 9.0)', () => {
    const cases = [
      {
        name: '6.0 then a wide',
        middlePoints: [{ over: 7, runs: 1, wickets: 0, legalBalls: 0, isLivePartial: true }],
        expectedOvers: '0.0',
        expectedRate: null,
      },
      {
        name: '7.5 overs (14 runs in 11 legal balls)',
        middlePoints: [
          { over: 7, runs: 8, wickets: 0, legalBalls: 6, isLivePartial: false },
          { over: 8, runs: 6, wickets: 0, legalBalls: 5, isLivePartial: true },
        ],
        expectedOvers: '1.5',
        expectedRate: 7.64,
      },
      {
        name: '8.2 overs (18 runs in 14 legal balls)',
        middlePoints: [
          { over: 7, runs: 7, wickets: 0, legalBalls: 6, isLivePartial: false },
          { over: 8, runs: 7, wickets: 0, legalBalls: 6, isLivePartial: false },
          { over: 9, runs: 4, wickets: 0, legalBalls: 2, isLivePartial: true },
        ],
        expectedOvers: '2.2',
        expectedRate: 7.71,
      },
      {
        name: '9.0 overs (18 runs in 18 legal balls)',
        middlePoints: [
          { over: 7, runs: 6, wickets: 0, legalBalls: 6, isLivePartial: false },
          { over: 8, runs: 6, wickets: 0, legalBalls: 6, isLivePartial: false },
          { over: 9, runs: 6, wickets: 0, legalBalls: 6, isLivePartial: false },
        ],
        expectedOvers: '3.0',
        expectedRate: 6.0,
      },
    ];

    for (const tc of cases) {
      const phases = computePhaseBreakdown(tc.middlePoints as never);
      const middle = phases[1] as unknown as {
        legalBalls?: number;
        oversDisplay?: string;
        runRate?: number | null;
      };
      expect(middle.oversDisplay, tc.name).toBe(tc.expectedOvers);
      expect(middle.runRate, tc.name).toBe(tc.expectedRate);
    }
  });

  it('Issue 4 regression: chart accessible summary, plotted bars, and phase totals stay unified when scorecard lags behind live match', () => {
    // Reproduce exact retest scenario:
    // Scorecard is still at 7.0 overs (54/3), while live match WS snapshot already moved to 7.1 (57/3)!
    const scorecardAt7_0: InningsScorecardDetail = {
      ...makeInnings(),
      runs: 54,
      wickets: 3,
      legalBalls: 42,
      oversDisplay: '7.0',
      overs: [
        { over: 1, runs: 8, wickets: 1, legalBalls: 6, bowlerId: 'aus-starc' },
        { over: 2, runs: 6, wickets: 0, legalBalls: 6, bowlerId: 'aus-hazlewood' },
        { over: 3, runs: 10, wickets: 1, legalBalls: 6, bowlerId: 'aus-starc' },
        { over: 4, runs: 8, wickets: 0, legalBalls: 6, bowlerId: 'aus-cummins' },
        { over: 5, runs: 7, wickets: 1, legalBalls: 6, bowlerId: 'aus-hazlewood' },
        { over: 6, runs: 8, wickets: 0, legalBalls: 6, bowlerId: 'aus-cummins' },
        { over: 7, runs: 7, wickets: 0, legalBalls: 6, bowlerId: 'aus-zampa' },
      ],
    };

    const liveMatchAt7_1 = makeMatchForPartialOver();
    liveMatchAt7_1.lastSeq = 43;
    liveMatchAt7_1.snapshot.score.runs = 57;
    liveMatchAt7_1.snapshot.score.wickets = 3;
    liveMatchAt7_1.snapshot.score.legalBalls = 43;
    liveMatchAt7_1.snapshot.score.oversDisplay = '7.1';
    liveMatchAt7_1.snapshot.score.currentOver = 8;
    liveMatchAt7_1.snapshot.thisOver = [
      {
        seq: 43,
        outcomeCode: '3',
        runsTotal: 3,
        legalBall: true,
        isWicket: false,
        isBoundary: false,
      },
    ];

    const vm = buildAnalysisViewModel(scorecardAt7_0, liveMatchAt7_1, 42);

    // Every single surface (plotted bars, phase sums, accessible summary) MUST agree on 54/3 at 7.0!
    const sumBarRuns = vm.points.reduce((s, p) => s + p.runs, 0);
    const sumPhaseRuns = vm.phases.reduce((s, p) => s + p.runs, 0);
    expect(sumBarRuns).toBe(54);
    expect(sumPhaseRuns).toBe(54);
    expect(vm.totalRuns).toBe(54);
    expect(vm.totalWickets).toBe(3);
    expect(vm.oversDisplay).toBe('7.0');
    expect(vm.isLagging).toBe(true);
    expect(vm.chartSummaryText).toContain('54/3');
    expect(vm.chartSummaryText).toContain('7.0 overs');
    expect(vm.chartSummaryText).not.toContain('57/3');
  });
});
