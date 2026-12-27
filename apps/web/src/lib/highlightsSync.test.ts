import { describe, expect, it } from 'vitest';
import type { WsSummaryEvent } from '@krikbuzz/shared';
import {
  mergeSummaryEvents,
  needsPreviousInningsHighlightsReconcile,
  prunePriorEditionHighlights,
  selectPreviousInningsHighlights,
  type HighlightsStore,
} from './highlightsSync';

function makeSummary(
  overrides: Partial<WsSummaryEvent> & {
    edition: number;
    innings: number;
    language: 'en' | 'hinglish';
  },
): WsSummaryEvent {
  return {
    type: 'summary',
    matchId: 'demo',
    asOfSeq: 120,
    source: 'deterministic',
    serverTime: '2026-12-28T00:00:00.000Z',
    items: [
      {
        id: '1',
        category: 'innings_total',
        text: 'AUS finished at 183/1 in 20.0 overs.',
        seqRefs: [120],
      },
      { id: '2', category: 'batting', text: 'T. Head scored 92 off 54 balls.', seqRefs: [110] },
      { id: '3', category: 'bowling', text: 'J. Bumrah took 1/24 in 4.0 overs.', seqRefs: [45] },
    ],
    ...overrides,
  };
}

describe('Issue 2 · Live highlights without refresh across innings transition, missed events, duplicates & prior edition', () => {
  it('renders delayed Innings 1 summary in the previous-innings slot even after the tab has already moved to Innings 2', () => {
    let store: HighlightsStore = {};

    // Tab was open at 19.3 (Innings 1 live) -> no previous-innings highlights yet
    const paramsInn1 = {
      matchId: 'demo',
      edition: 8,
      currentInnings: 1,
      matchStatus: 'live' as const,
      hasFirstInningsSummary: false,
    };
    expect(selectPreviousInningsHighlights(store, paramsInn1)).toEqual([]);
    expect(needsPreviousInningsHighlightsReconcile(store, paramsInn1)).toBe(false);

    // Innings 1 ends and tab transitions into Innings 2 chase (before delayed summary worker finishes!)
    const paramsInn2 = {
      matchId: 'demo',
      edition: 8,
      currentInnings: 2,
      matchStatus: 'live' as const,
      hasFirstInningsSummary: true,
    };
    // Client detects missing Innings 1 highlights and schedules bounded reconciliation
    expect(needsPreviousInningsHighlightsReconcile(store, paramsInn2)).toBe(true);

    // Delayed Innings 1 summary arrives via WS or REST while tab is already at 8.1 of Innings 2!
    const enSummary = makeSummary({ edition: 8, innings: 1, language: 'en', asOfSeq: 240 });
    const hiSummary = makeSummary({ edition: 8, innings: 1, language: 'hinglish', asOfSeq: 240 });
    store = mergeSummaryEvents(store, [enSummary, hiSummary], {
      activeMatchId: 'demo',
      activeEdition: 8,
    });

    const visible = selectPreviousInningsHighlights(store, paramsInn2);
    expect(visible).toHaveLength(2);
    expect(visible[0]!.language).toBe('en');
    expect(visible[0]!.items).toHaveLength(3);
    expect(visible[1]!.language).toBe('hinglish');
    // Reconcile is no longer needed once summaries are present
    expect(needsPreviousInningsHighlightsReconcile(store, paramsInn2)).toBe(false);
  });

  it('deduplicates repeated summary events and rejects stale delayed summaries from a prior edition', () => {
    let store: HighlightsStore = {};
    const en8 = makeSummary({ edition: 8, innings: 1, language: 'en', asOfSeq: 240 });

    // Deliver the exact same summary twice (e.g., WS + REST reconcile) -> zero duplicates!
    store = mergeSummaryEvents(store, [en8, en8], { activeMatchId: 'demo', activeEdition: 8 });
    expect(Object.keys(store)).toHaveLength(1);

    // A delayed summary from prior Edition 7 arrives while match is on Edition 8 -> rejected!
    const staleEd7 = makeSummary({ edition: 7, innings: 1, language: 'en', asOfSeq: 120 });
    store = mergeSummaryEvents(store, [staleEd7], { activeMatchId: 'demo', activeEdition: 8 });
    expect(Object.keys(store)).toHaveLength(1);
    expect(Object.values(store)[0]!.edition).toBe(8);

    // Match loops to Edition 9 -> Edition 8 summaries are pruned so old card never lingers
    store = prunePriorEditionHighlights(store, 'demo', 9);
    expect(Object.keys(store)).toHaveLength(0);
  });
});
