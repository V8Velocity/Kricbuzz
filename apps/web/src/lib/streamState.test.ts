import { describe, expect, it } from 'vitest';
import type { Delivery, MatchSummary, WsBallEvent } from '@krikbuzz/shared';
import {
  applyBallToStream,
  applyChatEvent,
  applyCommentaryPatch,
  applyLeaderboardEvent,
  applyRepairedBallsToStream,
  applySummaryEvent,
  computeReconnectDelayMs,
  createInitialStreamStore,
} from './streamState';

function makeBaseMatch(lastSeq: number = 5): MatchSummary {
  const snapshot: MatchSummary['snapshot'] = {
    matchId: 'demo',
    lastSeq,
    edition: 1,
    innings: 1,
    status: 'live',
    battingTeamCode: 'IND',
    bowlingTeamCode: 'AUS',
    score: {
      innings: 1,
      battingTeamCode: 'IND',
      bowlingTeamCode: 'AUS',
      runs: 10,
      wickets: 0,
      legalBalls: lastSeq,
      oversDisplay: `0.${lastSeq}`,
      completedOvers: 0,
      ballsInCurrentOver: lastSeq % 6,
      currentOver: 1,
      deliveriesInCurrentOver: lastSeq,
      status: 'live',
    },
    firstInningsSummary: null,
    target: null,
    runsNeeded: null,
    ballsRemaining: 120 - lastSeq,
    crr: 12,
    rrr: null,
    freeHit: false,
    batters: [],
    bowler: {
      playerId: 'aus-starc',
      name: 'Mitchell Starc',
      shortName: 'M. Starc',
      overs: `0.${lastSeq}`,
      legalBalls: lastSeq,
      maidens: 0,
      runsConceded: 10,
      wickets: 0,
      economy: 12,
    },
    thisOver: [],
    lastDeliveryOutcome: '1',
    situationText: 'Live',
    resultText: null,
    nextPrediction: {
      open: true,
      edition: 1,
      innings: 1,
      over: 2,
      buckets: ['0-5', '6-10', '11+'],
      locksAt: 'Locks on first delivery of over 2',
      legalBallsUntilOverStarts: 1,
      closedReason: null,
    },
    updatedAt: '2026-12-27T00:00:00.000Z',
  };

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
          name: `Bowler ${idx + 1}`,
          shortName: `B${idx + 1}`,
          role: 'bowler',
          battingOrder: idx + 1,
          battingStyle: 'RHB',
          bowlingStyle: 'Right-arm fast',
          isCaptain: idx === 0,
          isWicketKeeper: idx === 2,
        })),
      },
    },
    currentEdition: 1,
    currentInnings: 1,
    lastSeq,
    nextPrediction: snapshot.nextPrediction,
    snapshot,
    updatedAt: '2026-12-27T00:00:00.000Z',
  };
}

function makeWsBall(seq: number): WsBallEvent {
  const match = makeBaseMatch(seq);
  return {
    type: 'ball',
    matchId: 'demo',
    seq,
    edition: 1,
    innings: 1,
    over: 2,
    ballInOver: ((seq - 1) % 6) + 1,
    deliveryInOver: ((seq - 1) % 6) + 1,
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
    commentaryText: `Deterministic commentary for ball ${seq}`,
    commentarySource: 'deterministic',
    snapshot: match.snapshot,
    serverTime: '2026-12-27T00:00:05.000Z',
  };
}

function makeRestDelivery(seq: number): Delivery {
  const ws = makeWsBall(seq);
  return {
    id: `00000000-0000-4000-8000-${String(seq).padStart(12, '0')}`,
    matchId: ws.matchId,
    seq: ws.seq,
    edition: ws.edition,
    innings: ws.innings,
    over: ws.over,
    ballInOver: ws.ballInOver,
    deliveryInOver: ws.deliveryInOver,
    legalBall: ws.legalBall,
    strikerId: 'ind-1',
    nonStrikerId: 'ind-2',
    bowlerId: 'aus-1',
    outcome: ws.outcome,
    commentaryText: ws.commentaryText,
    commentarySource: ws.commentarySource,
    snapshot: ws.snapshot,
    createdAt: ws.serverTime,
  };
}

describe('web matchStream state machine (cursor, dedup, gap repair, non-ball isolation)', () => {
  it('advances contiguously, discards duplicates, detects gaps, and repairs via REST + pending buffer', () => {
    let store = createInitialStreamStore({ match: makeBaseMatch(5) });
    expect(store.lastContiguousSeq).toBe(5);

    // Apply seq 6 contiguously
    const r6 = applyBallToStream(store, makeWsBall(6));
    expect(r6.status).toBe('applied');
    store = r6.store;
    expect(store.lastContiguousSeq).toBe(6);

    // Duplicate seq 6 and stale seq 4 are discarded
    expect(applyBallToStream(store, makeWsBall(6)).status).toBe('duplicate');
    expect(applyBallToStream(store, makeWsBall(4)).status).toBe('duplicate');

    // Seq 9 arrives early (gap for 7 and 8): buffered, cursor stays 6!
    const r9 = applyBallToStream(store, makeWsBall(9));
    expect(r9.status).toBe('gap_detected');
    expect(r9.gapFromSeq).toBe(6);
    store = r9.store;
    expect(store.lastContiguousSeq).toBe(6);

    // REST returns [7, 8]; repair merges [7, 8] AND drains buffered [9] contiguously!
    store = applyRepairedBallsToStream(store, [makeRestDelivery(7), makeRestDelivery(8)]);
    expect(store.lastContiguousSeq).toBe(9);
    expect(store.balls.map((b) => b.seq)).toEqual([9, 8, 7, 6]);
    expect(Object.keys(store.pendingFutureBalls)).toHaveLength(0);
  });

  it('keeps non-ball events (commentary, chat, leaderboard, summary) strictly outside the delivery cursor', () => {
    let store = createInitialStreamStore({ match: makeBaseMatch(5) });
    store = applyBallToStream(store, makeWsBall(6)).store;
    expect(store.lastContiguousSeq).toBe(6);

    // Commentary patch updates seq 6 text without changing lastContiguousSeq
    store = applyCommentaryPatch(store, {
      type: 'commentary',
      matchId: 'demo',
      seq: 6,
      text: 'Crisp single pushed into the off-side gap.',
      source: 'ai',
      serverTime: '2026-12-27T00:00:06.000Z',
    });
    expect(store.lastContiguousSeq).toBe(6);
    expect(store.balls[0]?.commentaryText).toBe('Crisp single pushed into the off-side gap.');
    expect(store.balls[0]?.commentarySource).toBe('ai');

    // Chat deduplicates by message.id without touching cursor
    const chatEv = {
      type: 'chat' as const,
      matchId: 'demo',
      message: {
        id: '11111111-1111-4111-8111-111111111111',
        matchId: 'demo',
        userId: '22222222-2222-4222-8222-222222222222',
        authorName: 'Aarav',
        text: 'Great shot!',
        createdAt: '2026-12-27T00:00:06.000Z',
      },
      serverTime: '2026-12-27T00:00:06.000Z',
    };
    store = applyChatEvent(store, chatEv);
    store = applyChatEvent(store, chatEv); // duplicate
    expect(store.chatMessages).toHaveLength(1);
    expect(store.lastContiguousSeq).toBe(6);

    // Leaderboard & summary stay outside delivery cursor
    store = applyLeaderboardEvent(store, {
      type: 'leaderboard',
      matchId: 'demo',
      edition: 1,
      entries: [
        {
          rank: 1,
          userId: '22222222-2222-4222-8222-222222222222',
          name: 'Aarav',
          points: 10,
          exactHits: 1,
          totalPredictions: 1,
        },
      ],
      serverTime: '2026-12-27T00:00:07.000Z',
    });
    expect(store.leaderboard).toHaveLength(1);
    expect(store.lastContiguousSeq).toBe(6);

    store = applySummaryEvent(store, {
      type: 'summary',
      matchId: 'demo',
      edition: 1,
      innings: 1,
      language: 'en',
      items: [
        { id: '1', category: 'batting', text: 'Item 1', seqRefs: [6] },
        { id: '2', category: 'bowling', text: 'Item 2', seqRefs: [6] },
        { id: '3', category: 'result', text: 'Item 3', seqRefs: [6] },
      ],
      source: 'deterministic',
      asOfSeq: 6,
      serverTime: '2026-12-27T00:00:08.000Z',
    });
    expect(store.latestSummary?.asOfSeq).toBe(6);
    expect(store.lastContiguousSeq).toBe(6);
  });

  it('computes bounded exponential backoff with jitter', () => {
    expect(computeReconnectDelayMs(0, { baseMs: 500, maxMs: 15000, random: () => 0 })).toBe(250);
    expect(computeReconnectDelayMs(0, { baseMs: 500, maxMs: 15000, random: () => 1 })).toBe(500);
    expect(computeReconnectDelayMs(3, { baseMs: 500, maxMs: 15000, random: () => 1 })).toBe(4000);
    expect(computeReconnectDelayMs(10, { baseMs: 500, maxMs: 15000, random: () => 1 })).toBe(15000);
    expect(computeReconnectDelayMs(10, { baseMs: 500, maxMs: 15000, random: () => 0 })).toBe(7500);
  });
});
