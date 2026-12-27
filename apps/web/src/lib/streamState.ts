import type {
  ChatMessage,
  Delivery,
  LeaderboardEntry,
  MatchSnapshot,
  MatchSummary,
  WsBallEvent,
  WsChatEvent,
  WsCommentaryEvent,
  WsLeaderboardEvent,
  WsSummaryEvent,
} from '@krikbuzz/shared';

export type StreamConnectionState = 'live' | 'catching_up' | 'reconnecting' | 'offline';

export const STREAM_STATUS_LABELS: Record<StreamConnectionState, string> = {
  live: 'Live',
  catching_up: 'Catching up',
  reconnecting: 'Reconnecting',
  offline: 'Offline',
};

export interface BallFeedItem {
  seq: number;
  edition: number;
  innings: number;
  over: number;
  ballInOver: number;
  legalBall: boolean;
  outcomeCode: string;
  runsTotal: number;
  isWicket: boolean;
  isBoundary: boolean;
  commentaryText: string;
  commentarySource: 'deterministic' | 'ai';
  serverTime: string;
}

export interface MatchStreamStore {
  matchId: string;
  lastContiguousSeq: number;
  targetCatchUpSeq: number;
  snapshot: MatchSnapshot;
  /** Recent balls ordered newest-first for UI display, bounded for memory safety. */
  balls: BallFeedItem[];
  /** Buffered future balls awaiting gap repair from REST/WS. */
  pendingFutureBalls: Record<number, WsBallEvent>;
  chatMessages: ChatMessage[];
  leaderboard: LeaderboardEntry[];
  latestSummary: WsSummaryEvent | null;
}

const MAX_FEED_ITEMS = 120;
const CURSOR_STORAGE_PREFIX = 'krikbuzz.cursor.';

function getSafeStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

export function loadStoredMatchCursor(matchId: string): number {
  const raw = getSafeStorage()?.getItem(`${CURSOR_STORAGE_PREFIX}${matchId}`);
  if (!raw) {
    return 0;
  }
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : 0;
}

export function saveStoredMatchCursor(matchId: string, seq: number): void {
  const safeSeq = Math.max(0, Math.floor(seq));
  getSafeStorage()?.setItem(`${CURSOR_STORAGE_PREFIX}${matchId}`, String(safeSeq));
}

export function deliveryToFeedItem(d: Delivery): BallFeedItem {
  return {
    seq: d.seq,
    edition: d.edition,
    innings: d.innings,
    over: d.over,
    ballInOver: d.ballInOver,
    legalBall: d.legalBall,
    outcomeCode: d.outcome.outcomeCode,
    runsTotal: d.outcome.runsTotal,
    isWicket: d.outcome.isWicket,
    isBoundary: d.outcome.isBoundary,
    commentaryText: d.commentaryText,
    commentarySource: d.commentarySource,
    serverTime: d.createdAt,
  };
}

export function wsBallToFeedItem(event: WsBallEvent): BallFeedItem {
  return {
    seq: event.seq,
    edition: event.edition,
    innings: event.innings,
    over: event.over,
    ballInOver: event.ballInOver,
    legalBall: event.legalBall,
    outcomeCode: event.outcome.outcomeCode,
    runsTotal: event.outcome.runsTotal,
    isWicket: event.outcome.isWicket,
    isBoundary: event.outcome.isBoundary,
    commentaryText: event.commentaryText,
    commentarySource: event.commentarySource,
    serverTime: event.serverTime,
  };
}

function upsertFeedItem(existing: BallFeedItem[], item: BallFeedItem): BallFeedItem[] {
  const filtered = existing.filter((b) => b.seq !== item.seq);
  const next = [item, ...filtered];
  next.sort((a, b) => b.seq - a.seq);
  return next.slice(0, MAX_FEED_ITEMS);
}

export function createInitialStreamStore(params: {
  match: MatchSummary;
  recentBalls?: Delivery[];
  chatMessages?: ChatMessage[];
  leaderboard?: LeaderboardEntry[];
}): MatchStreamStore {
  const recent = (params.recentBalls ?? [])
    .map(deliveryToFeedItem)
    .sort((a, b) => b.seq - a.seq)
    .slice(0, MAX_FEED_ITEMS);

  return {
    matchId: params.match.id,
    lastContiguousSeq: params.match.lastSeq,
    targetCatchUpSeq: params.match.lastSeq,
    snapshot: params.match.snapshot,
    balls: recent,
    pendingFutureBalls: {},
    chatMessages: params.chatMessages ?? [],
    leaderboard: params.leaderboard ?? [],
    latestSummary: null,
  };
}

export interface ApplyBallOutcome {
  store: MatchStreamStore;
  status: 'applied' | 'duplicate' | 'gap_detected';
  gapFromSeq?: number;
}

/**
 * Applies a live or replayed WS ball event strictly in contiguous seq order.
 * - Discards duplicates (seq <= lastContiguousSeq).
 * - Advances cursor contiguously and drains any buffered future balls when seq === lastContiguousSeq + 1.
 * - Buffers out-of-order future balls and signals gap_detected so the client repairs via REST.
 */
export function applyBallToStream(store: MatchStreamStore, event: WsBallEvent): ApplyBallOutcome {
  if (event.matchId !== store.matchId) {
    return { store, status: 'duplicate' };
  }

  if (event.seq <= store.lastContiguousSeq) {
    return { store, status: 'duplicate' };
  }

  if (event.seq > store.lastContiguousSeq + 1) {
    return {
      store: {
        ...store,
        pendingFutureBalls: {
          ...store.pendingFutureBalls,
          [event.seq]: event,
        },
      },
      status: 'gap_detected',
      gapFromSeq: store.lastContiguousSeq,
    };
  }

  // Exact contiguous next seq === lastContiguousSeq + 1
  let nextSeq = event.seq;
  let nextSnapshot = event.snapshot;
  let nextBalls = upsertFeedItem(store.balls, wsBallToFeedItem(event));
  const nextPending = { ...store.pendingFutureBalls };
  delete nextPending[event.seq];

  // Drain any contiguous buffered future balls immediately
  while (nextPending[nextSeq + 1] !== undefined) {
    const buffered = nextPending[nextSeq + 1]!;
    delete nextPending[nextSeq + 1];
    nextSeq = buffered.seq;
    nextSnapshot = buffered.snapshot;
    nextBalls = upsertFeedItem(nextBalls, wsBallToFeedItem(buffered));
  }

  return {
    store: {
      ...store,
      lastContiguousSeq: nextSeq,
      targetCatchUpSeq: Math.max(store.targetCatchUpSeq, nextSeq),
      snapshot: nextSnapshot,
      balls: nextBalls,
      pendingFutureBalls: nextPending,
    },
    status: 'applied',
  };
}

/**
 * Merges REST-repaired deliveries (GET /api/matches/:id/balls?since=<cursor>) and any
 * buffered future WS balls strictly in contiguous ascending seq order.
 */
export function applyRepairedBallsToStream(
  store: MatchStreamStore,
  restBalls: Delivery[],
): MatchStreamStore {
  const bySeq = new Map<number, { feedItem: BallFeedItem; snapshot: MatchSnapshot }>();

  for (const d of restBalls) {
    if (d.matchId === store.matchId && d.seq > store.lastContiguousSeq) {
      bySeq.set(d.seq, {
        feedItem: deliveryToFeedItem(d),
        snapshot: d.snapshot,
      });
    }
  }

  for (const buffered of Object.values(store.pendingFutureBalls)) {
    if (buffered.seq > store.lastContiguousSeq && !bySeq.has(buffered.seq)) {
      bySeq.set(buffered.seq, {
        feedItem: wsBallToFeedItem(buffered),
        snapshot: buffered.snapshot,
      });
    }
  }

  let nextSeq = store.lastContiguousSeq;
  let nextSnapshot = store.snapshot;
  let nextBalls = store.balls;
  const nextPending = { ...store.pendingFutureBalls };

  while (bySeq.has(nextSeq + 1)) {
    const entry = bySeq.get(nextSeq + 1)!;
    nextSeq += 1;
    nextSnapshot = entry.snapshot;
    nextBalls = upsertFeedItem(nextBalls, entry.feedItem);
    delete nextPending[nextSeq];
  }

  // Also refresh commentary text on already-present recent balls from REST history
  for (const d of restBalls) {
    if (d.seq <= store.lastContiguousSeq) {
      const idx = nextBalls.findIndex((b) => b.seq === d.seq);
      if (idx !== -1 && nextBalls[idx]!.commentaryText !== d.commentaryText) {
        nextBalls = nextBalls.map((item) =>
          item.seq === d.seq
            ? {
                ...item,
                commentaryText: d.commentaryText,
                commentarySource: d.commentarySource,
              }
            : item,
        );
      }
    }
  }

  return {
    ...store,
    lastContiguousSeq: nextSeq,
    targetCatchUpSeq: Math.max(store.targetCatchUpSeq, nextSeq),
    snapshot: nextSnapshot,
    balls: nextBalls,
    pendingFutureBalls: nextPending,
  };
}

/**
 * Non-ball events strictly stay outside lastContiguousSeq.
 */
export function applyCommentaryPatch(
  store: MatchStreamStore,
  event: WsCommentaryEvent,
): MatchStreamStore {
  if (event.matchId !== store.matchId) {
    return store;
  }
  const hasBall = store.balls.some((b) => b.seq === event.seq);
  if (!hasBall) {
    return store;
  }
  return {
    ...store,
    balls: store.balls.map((item) =>
      item.seq === event.seq
        ? { ...item, commentaryText: event.text, commentarySource: event.source }
        : item,
    ),
  };
}

export function applyChatEvent(store: MatchStreamStore, event: WsChatEvent): MatchStreamStore {
  if (event.matchId !== store.matchId) {
    return store;
  }
  if (store.chatMessages.some((m) => m.id === event.message.id)) {
    return store;
  }
  return {
    ...store,
    chatMessages: [...store.chatMessages, event.message].slice(-100),
  };
}

export function applyLeaderboardEvent(
  store: MatchStreamStore,
  event: WsLeaderboardEvent,
): MatchStreamStore {
  if (event.matchId !== store.matchId) {
    return store;
  }
  return {
    ...store,
    leaderboard: event.entries,
  };
}

export function applySummaryEvent(
  store: MatchStreamStore,
  event: WsSummaryEvent,
): MatchStreamStore {
  if (event.matchId !== store.matchId) {
    return store;
  }
  return {
    ...store,
    latestSummary: event,
  };
}

/**
 * Computes exponential backoff with equal jitter (50%–100% of exponential cap)
 * to prevent synchronized reconnect storms across mobile fans.
 */
export function computeReconnectDelayMs(
  attempt: number,
  options?: {
    baseMs?: number;
    maxMs?: number;
    random?: () => number;
  },
): number {
  const baseMs = options?.baseMs ?? 500;
  const maxMs = options?.maxMs ?? 15_000;
  const rand = options?.random ?? Math.random;
  const safeAttempt = Math.max(0, Math.floor(attempt));
  const exp = Math.min(maxMs, baseMs * Math.pow(2, safeAttempt));
  const jittered = exp * (0.5 + 0.5 * Math.min(1, Math.max(0, rand())));
  return Math.round(jittered);
}
