import { describe, expect, it } from 'vitest';
import type { InningsScorecardDetail, MatchSummary } from '@krikbuzz/shared';
import { buildOverChartPoints, computePhaseBreakdown } from './AnalysisPanel';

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
      isLivePartial: true,
    });

    const phases = computePhaseBreakdown(points);
    expect(phases).toEqual([
      { label: 'Powerplay (1–6)', oversCount: 6, runs: 54, wickets: 2 },
      { label: 'Middle (7–15)', oversCount: 2, runs: 10, wickets: 0 },
      { label: 'Death (16–20)', oversCount: 0, runs: 0, wickets: 0 },
    ]);
  });
});
