import { describe, expect, it } from 'vitest';
import { loadOfflinePublicSnapshot, saveOfflinePublicSnapshot } from './offlineStore';

describe('offlineStore', () => {
  it('saves and loads public offline match snapshot cleanly when IndexedDB is unavailable', async () => {
    const storage = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => storage.get(k) ?? null,
        setItem: (k: string, v: string) => storage.set(k, v),
        removeItem: (k: string) => storage.delete(k),
      },
    });

    const sample = {
      matchId: 'demo',
      match: {
        id: 'demo',
        title: 'India vs Australia',
      } as never,
      scorecard: null,
      seq: 18,
      savedAt: '2026-12-27T16:00:00.000Z',
    };

    await saveOfflinePublicSnapshot(sample);
    const loaded = await loadOfflinePublicSnapshot('demo');
    expect(loaded).not.toBeNull();
    expect(loaded?.seq).toBe(18);
    expect(loaded?.savedAt).toBe('2026-12-27T16:00:00.000Z');
  });
});
