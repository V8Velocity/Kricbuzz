import { describe, expect, it } from 'vitest';
import type { MatchSummary } from '@krikbuzz/shared';
import { evaluatePredictionDraft, type PredictionDraft } from './drafts';

function buildMatchFixture(overrides?: {
  id?: string;
  currentEdition?: number;
  open?: boolean;
  innings?: number;
  over?: number | null;
}): MatchSummary {
  const edition = overrides?.currentEdition ?? 1;
  const innings = overrides?.innings ?? 1;
  const open = overrides?.open ?? true;
  const over = overrides?.over !== undefined ? overrides.over : 1;

  return {
    id: overrides?.id ?? 'demo',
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
        players: Array.from({ length: 11 }, (_, idx) => ({
          id: `ind-${idx + 1}`,
          name: `Player ${idx + 1}`,
          shortName: `P${idx + 1}`,
          role: 'batter',
          battingOrder: idx + 1,
          battingStyle: 'RHB',
          bowlingStyle: null,
          isCaptain: idx === 0,
          isWicketKeeper: idx === 4,
        })),
      },
      away: {
        code: 'AUS',
        name: 'Australia',
        shortName: 'AUS',
        primaryColor: '#F5C400',
        accentColor: '#006A4E',
        players: Array.from({ length: 11 }, (_, idx) => ({
          id: `aus-${idx + 1}`,
          name: `Player ${idx + 1}`,
          shortName: `A${idx + 1}`,
          role: 'bowler',
          battingOrder: idx + 1,
          battingStyle: 'RHB',
          bowlingStyle: 'Right-arm fast',
          isCaptain: idx === 0,
          isWicketKeeper: idx === 2,
        })),
      },
    },
    currentEdition: edition,
    currentInnings: innings,
    lastSeq: 0,
    nextPrediction: {
      open,
      edition,
      innings,
      over,
      buckets: ['0-5', '6-10', '11+'],
      locksAt: open && over !== null ? `Locks on first delivery of over ${over}` : 'Window closed',
      legalBallsUntilOverStarts: open ? 0 : null,
      closedReason: open ? null : 'final_over_in_progress',
    },
    snapshot: {
      matchId: overrides?.id ?? 'demo',
      lastSeq: 0,
      edition,
      innings,
      status: 'live',
      battingTeamCode: 'IND',
      bowlingTeamCode: 'AUS',
      score: {
        innings,
        battingTeamCode: 'IND',
        bowlingTeamCode: 'AUS',
        runs: 0,
        wickets: 0,
        legalBalls: 0,
        oversDisplay: '0.0',
        completedOvers: 0,
        ballsInCurrentOver: 0,
        currentOver: 1,
        deliveriesInCurrentOver: 0,
        status: 'live',
      },
      firstInningsSummary: null,
      target: null,
      runsNeeded: null,
      ballsRemaining: 120,
      crr: 0,
      rrr: null,
      freeHit: false,
      batters: [],
      bowler: {
        playerId: 'aus-1',
        name: 'Player 1',
        shortName: 'A1',
        overs: '0.0',
        legalBalls: 0,
        maidens: 0,
        runsConceded: 0,
        wickets: 0,
        economy: 0,
      },
      thisOver: [],
      lastDeliveryOutcome: null,
      situationText: 'Live',
      resultText: null,
      nextPrediction: {
        open,
        edition,
        innings,
        over,
        buckets: ['0-5', '6-10', '11+'],
        locksAt:
          open && over !== null ? `Locks on first delivery of over ${over}` : 'Window closed',
        legalBallsUntilOverStarts: open ? 0 : null,
        closedReason: open ? null : 'final_over_in_progress',
      },
      updatedAt: '2026-12-27T00:00:00.000Z',
    },
    updatedAt: '2026-12-27T00:00:00.000Z',
  };
}

describe('evaluatePredictionDraft (guest login draft preservation)', () => {
  const baseDraft: PredictionDraft = {
    matchId: 'demo',
    edition: 1,
    innings: 1,
    over: 5,
    bucket: '6-10',
  };

  it('prompts confirmation when the exact drafted edition, innings, and over are still open', () => {
    const latest = buildMatchFixture({ currentEdition: 1, innings: 1, over: 5, open: true });
    const result = evaluatePredictionDraft(baseDraft, latest);
    expect(result.status).toBe('still_open');
    expect(result.draft).toEqual(baseDraft);
  });

  it('marks the draft closed and NEVER moves it to a newer over when the over advances during login', () => {
    const latest = buildMatchFixture({ currentEdition: 1, innings: 1, over: 6, open: true });
    const result = evaluatePredictionDraft(baseDraft, latest);
    expect(result.status).toBe('closed');
    if (result.status === 'closed') {
      expect(result.reason).toBe('over_closed');
      expect(result.draft.over).toBe(5); // Never silently rewritten to 6
      expect(result.message).toContain('NOT moved');
    }
  });

  it('rejects a draft when the demo simulation loops to a new edition', () => {
    const latest = buildMatchFixture({ currentEdition: 2, innings: 1, over: 5, open: true });
    const result = evaluatePredictionDraft(baseDraft, latest);
    expect(result.status).toBe('closed');
    if (result.status === 'closed') {
      expect(result.reason).toBe('stale_edition');
    }
  });

  it('rejects a draft when the prediction window has closed', () => {
    const latest = buildMatchFixture({ currentEdition: 1, innings: 1, over: null, open: false });
    const result = evaluatePredictionDraft(baseDraft, latest);
    expect(result.status).toBe('closed');
    if (result.status === 'closed') {
      expect(result.reason).toBe('window_closed');
    }
  });
});
