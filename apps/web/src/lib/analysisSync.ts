import type { MatchScorecardResponse } from '@krikbuzz/shared';

export interface LiveCursor {
  matchId: string;
  edition: number;
  lastSeq: number;
}

export interface ScorecardSyncState {
  visible: MatchScorecardResponse | null;
  bufferedFuture: MatchScorecardResponse | null;
}

export function createInitialScorecardSyncState(
  initial: MatchScorecardResponse | null = null,
  liveCursor?: LiveCursor,
): ScorecardSyncState {
  const empty: ScorecardSyncState = { visible: null, bufferedFuture: null };
  if (!initial) {
    return empty;
  }
  if (!liveCursor) {
    return { visible: initial, bufferedFuture: null };
  }
  return receiveScorecardResponse(empty, initial, liveCursor);
}

function isNewerScorecard(
  candidate: MatchScorecardResponse,
  baseline: MatchScorecardResponse,
): boolean {
  if (candidate.edition !== baseline.edition) {
    return candidate.edition > baseline.edition;
  }
  return candidate.lastSeq > baseline.lastSeq;
}

/**
 * Accepts a REST scorecard response against the authoritative applied live WS cursor.
 *
 * Guarantees:
 * - Analysis NEVER renders a future ball ahead of the live scoreboard (if incoming.edition > live.edition
 *   or incoming.lastSeq > live.lastSeq, it is buffered until the matching live ball is applied).
 * - Late out-of-order responses NEVER overwrite a newer visible scorecard for the same edition.
 * - Stale responses from an earlier edition are ignored cleanly.
 */
export function receiveScorecardResponse(
  state: ScorecardSyncState,
  incoming: MatchScorecardResponse,
  liveCursor: LiveCursor,
): ScorecardSyncState {
  if (incoming.matchId !== liveCursor.matchId) {
    return state;
  }

  // Drop stale responses from a prior edition
  if (incoming.edition < liveCursor.edition) {
    return state;
  }

  // Buffer if REST overtook WebSocket (future edition or future seq)
  const isAhead =
    incoming.edition > liveCursor.edition ||
    (incoming.edition === liveCursor.edition && incoming.lastSeq > liveCursor.lastSeq);

  if (isAhead) {
    const nextBuffered =
      state.bufferedFuture && !isNewerScorecard(incoming, state.bufferedFuture)
        ? state.bufferedFuture
        : incoming;
    return {
      visible: state.visible && state.visible.edition === liveCursor.edition ? state.visible : null,
      bufferedFuture: nextBuffered,
    };
  }

  // incoming.edition === liveCursor.edition && incoming.lastSeq <= liveCursor.lastSeq
  if (
    state.visible &&
    state.visible.edition === incoming.edition &&
    incoming.lastSeq < state.visible.lastSeq
  ) {
    // Late out-of-order response must never roll back a newer visible chart
    return state;
  }

  const nextBuffered =
    state.bufferedFuture &&
    (state.bufferedFuture.edition > liveCursor.edition ||
      (state.bufferedFuture.edition === liveCursor.edition &&
        state.bufferedFuture.lastSeq > liveCursor.lastSeq))
      ? state.bufferedFuture
      : null;

  return {
    visible: incoming,
    bufferedFuture: nextBuffered,
  };
}

/**
 * Advances the applied live cursor when a WebSocket ball, gap repair, or reconnect commits.
 * Automatically promotes any buffered future scorecard whose cursor has now been reached.
 */
export function advanceLiveCursor(
  state: ScorecardSyncState,
  nextCursor: LiveCursor,
): ScorecardSyncState {
  let visible = state.visible;
  let bufferedFuture = state.bufferedFuture;

  // Discard stale visible/buffered charts from prior editions
  if (visible && visible.edition < nextCursor.edition) {
    visible = null;
  }
  if (bufferedFuture && bufferedFuture.edition < nextCursor.edition) {
    bufferedFuture = null;
  }

  // Promote buffered scorecard once the live scoreboard catches up to its seq
  if (
    bufferedFuture &&
    bufferedFuture.matchId === nextCursor.matchId &&
    bufferedFuture.edition === nextCursor.edition &&
    bufferedFuture.lastSeq <= nextCursor.lastSeq
  ) {
    if (
      !visible ||
      visible.edition !== bufferedFuture.edition ||
      bufferedFuture.lastSeq >= visible.lastSeq
    ) {
      visible = bufferedFuture;
    }
    bufferedFuture = null;
  }

  return { visible, bufferedFuture };
}

/**
 * Returns true if a buffered scorecard is still ahead of the applied live cursor,
 * indicating a potential missed WS delivery that should trigger the existing replay path.
 */
export function hasPendingFutureScorecard(
  state: ScorecardSyncState,
  liveCursor: LiveCursor,
): boolean {
  if (!state.bufferedFuture || state.bufferedFuture.matchId !== liveCursor.matchId) {
    return false;
  }
  return (
    state.bufferedFuture.edition > liveCursor.edition ||
    (state.bufferedFuture.edition === liveCursor.edition &&
      state.bufferedFuture.lastSeq > liveCursor.lastSeq)
  );
}
