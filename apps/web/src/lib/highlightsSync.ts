import type { MatchStatus, WsSummaryEvent } from '@krikbuzz/shared';

export type HighlightsStore = Record<string, WsSummaryEvent>;

export const HIGHLIGHTS_RETRY_DELAYS_MS = [500, 1500, 3000, 5000] as const;

export function makeHighlightKey(
  summary: Pick<WsSummaryEvent, 'matchId' | 'edition' | 'innings' | 'language'>,
): string {
  return `${summary.matchId}:${summary.edition}:${summary.innings}:${summary.language}`;
}

/**
 * Merges incoming summary events (from WS or REST) keyed strictly by
 * `(matchId, edition, innings, language)`:
 * - Deduplicates repeated events cleanly (no duplicate cards).
 * - Rejects stale delayed events from a prior edition (`edition < activeEdition`).
 */
export function mergeSummaryEvents(
  store: HighlightsStore,
  incoming: WsSummaryEvent[],
  scope?: { activeMatchId?: string; activeEdition?: number },
): HighlightsStore {
  if (incoming.length === 0) {
    return store;
  }

  let changed = false;
  const next: HighlightsStore = { ...store };

  for (const ev of incoming) {
    if (scope?.activeMatchId && ev.matchId !== scope.activeMatchId) {
      continue;
    }
    if (scope?.activeEdition !== undefined && ev.edition < scope.activeEdition) {
      continue;
    }
    const key = makeHighlightKey(ev);
    const existing = next[key];
    if (!existing || ev.asOfSeq > existing.asOfSeq || ev.serverTime !== existing.serverTime) {
      next[key] = ev;
      changed = true;
    }
  }

  return changed ? next : store;
}

/**
 * Prunes highlights belonging to older editions when a match loops to a new edition.
 */
export function prunePriorEditionHighlights(
  store: HighlightsStore,
  matchId: string,
  currentEdition: number,
): HighlightsStore {
  const next: HighlightsStore = {};
  let changed = false;

  for (const [key, ev] of Object.entries(store)) {
    if (ev.matchId === matchId && ev.edition < currentEdition) {
      changed = true;
      continue;
    }
    next[key] = ev;
  }

  return changed ? next : store;
}

export interface PreviousInningsSelectionParams {
  matchId: string;
  edition: number;
  currentInnings: number;
  matchStatus: MatchStatus;
  hasFirstInningsSummary: boolean;
}

/**
 * Selects the completed previous-innings highlights (Innings 1) for the active edition.
 * Even if the summary arrives AFTER the client has already switched to Innings 2,
 * it renders directly in the previous-innings slot without a reload or duplicate card.
 */
export function selectPreviousInningsHighlights(
  store: HighlightsStore,
  params: PreviousInningsSelectionParams,
): WsSummaryEvent[] {
  const firstInningsEnded =
    params.currentInnings === 2 ||
    params.matchStatus === 'innings_break' ||
    params.matchStatus === 'completed' ||
    params.hasFirstInningsSummary;

  if (!firstInningsEnded) {
    return [];
  }

  const matched = Object.values(store).filter(
    (ev) => ev.matchId === params.matchId && ev.edition === params.edition && ev.innings === 1,
  );

  // Stable order: English first, then Hinglish
  return matched.sort((a, b) => (a.language === b.language ? 0 : a.language === 'en' ? -1 : 1));
}

export function needsPreviousInningsHighlightsReconcile(
  store: HighlightsStore,
  params: PreviousInningsSelectionParams,
): boolean {
  const firstInningsEnded =
    params.currentInnings === 2 ||
    params.matchStatus === 'innings_break' ||
    params.matchStatus === 'completed' ||
    params.hasFirstInningsSummary;

  if (!firstInningsEnded) {
    return false;
  }

  return selectPreviousInningsHighlights(store, params).length === 0;
}
