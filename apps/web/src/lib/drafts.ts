import type { MatchSummary, PredictionBucket } from '@krikbuzz/shared';

export interface PredictionDraft {
  matchId: string;
  edition: number;
  innings: number;
  over: number;
  bucket: PredictionBucket;
}

export interface ChatDraft {
  matchId: string;
  text: string;
}

export type PredictionDraftEvaluation =
  | {
      status: 'still_open';
      draft: PredictionDraft;
      message: string;
    }
  | {
      status: 'closed';
      draft: PredictionDraft;
      reason: 'match_mismatch' | 'stale_edition' | 'over_closed' | 'window_closed';
      message: string;
    };

/**
 * Rechecks a preserved guest prediction draft against the authoritative server match state after login.
 * NEVER rewrites or silently moves a draft to a different over, innings, or edition.
 */
export function evaluatePredictionDraft(
  draft: PredictionDraft,
  latestMatch: MatchSummary,
): PredictionDraftEvaluation {
  if (latestMatch.id !== draft.matchId) {
    return {
      status: 'closed',
      draft,
      reason: 'match_mismatch',
      message: 'This prediction draft belongs to a different match and was not submitted.',
    };
  }

  if (latestMatch.currentEdition !== draft.edition) {
    return {
      status: 'closed',
      draft,
      reason: 'stale_edition',
      message: `Simulation moved to Edition #${latestMatch.currentEdition}. Your Edition #${draft.edition}, Over ${draft.over} (${draft.bucket}) pick expired and was not moved to a new over.`,
    };
  }

  const next = latestMatch.nextPrediction;
  if (!next.open || next.over === null) {
    return {
      status: 'closed',
      draft,
      reason: 'window_closed',
      message: `Over ${draft.over} is no longer open (${next.locksAt}). Your ${draft.bucket} pick was not submitted.`,
    };
  }

  if (next.innings !== draft.innings || next.over !== draft.over) {
    return {
      status: 'closed',
      draft,
      reason: 'over_closed',
      message: `Innings ${draft.innings}, Over ${draft.over} has already closed while signing in (currently open: Innings ${next.innings}, Over ${next.over}). Your ${draft.bucket} pick was NOT moved to another over.`,
    };
  }

  return {
    status: 'still_open',
    draft,
    message: `Innings ${draft.innings}, Over ${draft.over} is still open. Confirm locking "${draft.bucket}" runs?`,
  };
}

const TOKEN_STORAGE_KEY = 'krikbuzz.auth.token';
const PREDICTION_DRAFT_KEY = 'krikbuzz.draft.prediction';
const CHAT_DRAFT_KEY = 'krikbuzz.draft.chat';

function getSafeStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      return window.sessionStorage;
    }
  } catch {
    return null;
  }
  return null;
}

export function loadAuthToken(): string | null {
  return getSafeStorage()?.getItem(TOKEN_STORAGE_KEY) ?? null;
}

export function saveAuthToken(token: string): void {
  getSafeStorage()?.setItem(TOKEN_STORAGE_KEY, token);
}

export function clearAuthToken(): void {
  getSafeStorage()?.removeItem(TOKEN_STORAGE_KEY);
}

export function savePredictionDraft(draft: PredictionDraft): void {
  getSafeStorage()?.setItem(PREDICTION_DRAFT_KEY, JSON.stringify(draft));
}

export function loadPredictionDraft(): PredictionDraft | null {
  const raw = getSafeStorage()?.getItem(PREDICTION_DRAFT_KEY);
  if (!raw) {
    return null;
  }
  try {
    return JSON.parse(raw) as PredictionDraft;
  } catch {
    return null;
  }
}

export function clearPredictionDraft(): void {
  getSafeStorage()?.removeItem(PREDICTION_DRAFT_KEY);
}

export function saveChatDraft(draft: ChatDraft): void {
  getSafeStorage()?.setItem(CHAT_DRAFT_KEY, JSON.stringify(draft));
}

export function loadChatDraft(): ChatDraft | null {
  const raw = getSafeStorage()?.getItem(CHAT_DRAFT_KEY);
  if (!raw) {
    return null;
  }
  try {
    return JSON.parse(raw) as ChatDraft;
  } catch {
    return null;
  }
}

export function clearChatDraft(): void {
  getSafeStorage()?.removeItem(CHAT_DRAFT_KEY);
}
