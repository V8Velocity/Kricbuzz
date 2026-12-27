import type { BallFeedItem } from './streamState';

export interface TimelineScope {
  edition: number;
  innings: number;
  maxShortcuts?: number;
}

/**
 * Returns distinct innings numbers present for the given edition (always includes currentInnings),
 * ordered ascending so the UI can show an explicit previous-innings switch (e.g. Innings 1 / Innings 2).
 */
export function getAvailableTimelineInnings(
  balls: Array<Pick<BallFeedItem, 'edition' | 'innings'>>,
  edition: number,
  currentInnings: number,
): number[] {
  const set = new Set<number>([currentInnings]);
  for (const b of balls) {
    if (b.edition === edition) {
      set.add(b.innings);
    }
  }
  return Array.from(set).sort((a, b) => a - b);
}

/**
 * Returns up to `maxShortcuts` (default 6) over numbers for a single (edition, innings),
 * ordered strictly by latest actual delivery `seq` descending (never mixing innings!).
 */
export function selectTimelineOvers(
  balls: Array<Pick<BallFeedItem, 'edition' | 'innings' | 'over' | 'seq'>>,
  scope: TimelineScope,
): number[] {
  const maxSeqByOver = new Map<number, number>();
  for (const b of balls) {
    if (b.edition !== scope.edition || b.innings !== scope.innings) {
      continue;
    }
    const prev = maxSeqByOver.get(b.over) ?? -1;
    if (b.seq > prev) {
      maxSeqByOver.set(b.over, b.seq);
    }
  }

  return Array.from(maxSeqByOver.entries())
    .sort((a, b) => b[1] - a[1] || b[0] - a[0])
    .slice(0, scope.maxShortcuts ?? 6)
    .map(([over]) => over);
}

/**
 * Filters feed deliveries for either live mode (current innings/edition) or a specific
 * historical `(edition, innings, over)` selection.
 */
export function filterBallsForTimeline<
  T extends Pick<BallFeedItem, 'edition' | 'innings' | 'over'>,
>(
  balls: T[],
  params: {
    edition: number;
    innings: number;
    selectedOver: number | null;
    isViewingPreviousInnings: boolean;
  },
): T[] {
  if (params.selectedOver !== null) {
    return balls.filter(
      (b) =>
        b.edition === params.edition &&
        b.innings === params.innings &&
        b.over === params.selectedOver,
    );
  }
  if (params.isViewingPreviousInnings) {
    return balls.filter((b) => b.edition === params.edition && b.innings === params.innings);
  }
  return balls;
}
