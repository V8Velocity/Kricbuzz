import type { MatchScorecardResponse, MatchSummary } from '@krikbuzz/shared';

export interface OfflineMatchSnapshot {
  matchId: string;
  match: MatchSummary;
  scorecard: MatchScorecardResponse | null;
  seq: number;
  savedAt: string;
}

const DB_NAME = 'krikbuzz-offline-v1';
const STORE_NAME = 'public_match_cache';
const LS_FALLBACK_PREFIX = 'krikbuzz_offline_public_v1:';

function openOfflineDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'matchId' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/**
 * Persists ONLY public match & scorecard state (never tokens, emails, or private responses)
 * so an offline reload renders a readable scorecard with an honest "Last updated" timestamp.
 */
export async function saveOfflinePublicSnapshot(record: OfflineMatchSnapshot): Promise<void> {
  const db = await openOfflineDb();
  if (db) {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(record);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
    db.close();
  }

  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(`${LS_FALLBACK_PREFIX}${record.matchId}`, JSON.stringify(record));
    }
  } catch {
    // Ignore storage quota errors
  }
}

export async function loadOfflinePublicSnapshot(
  matchId: string,
): Promise<OfflineMatchSnapshot | null> {
  const db = await openOfflineDb();
  if (db) {
    const fromIdb = await new Promise<OfflineMatchSnapshot | null>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(matchId);
        req.onsuccess = () => resolve((req.result as OfflineMatchSnapshot | undefined) ?? null);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    db.close();
    if (fromIdb) {
      return fromIdb;
    }
  }

  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(`${LS_FALLBACK_PREFIX}${matchId}`);
      if (raw) {
        return JSON.parse(raw) as OfflineMatchSnapshot;
      }
    }
  } catch {
    return null;
  }
  return null;
}
