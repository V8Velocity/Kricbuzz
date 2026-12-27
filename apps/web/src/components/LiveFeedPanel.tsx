import { useEffect, useMemo, useRef, useState } from 'react';
import type { BallFeedItem } from '../lib/streamState';
import { DeliveryChip } from './BrandAndFlags';

export interface LiveFeedPanelProps {
  balls: BallFeedItem[];
  lastContiguousSeq: number;
  oversDisplay?: string;
  highlightedSeq?: number | null;
  onClearHighlight?: () => void;
}

/**
 * Formats a delivery in consistent cricket notation ("Over 5 · Ball 4" or "Over 5 · Extra").
 */
export function formatDeliveryLabel(
  ball: Pick<BallFeedItem, 'over' | 'ballInOver' | 'legalBall'>,
): string {
  if (!ball.legalBall) {
    return `Over ${ball.over} · Extra`;
  }
  return `Over ${ball.over} · Ball ${ball.ballInOver}`;
}

export function LiveFeedPanel({
  balls,
  lastContiguousSeq,
  oversDisplay,
  highlightedSeq = null,
  onClearHighlight,
}: LiveFeedPanelProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [isScrolledAway, setIsScrolledAway] = useState(false);
  const [unseenCount, setUnseenCount] = useState(0);
  const prevTopSeqRef = useRef<number>(balls[0]?.seq ?? 0);

  // Never steal scroll position when reading older balls!
  useEffect(() => {
    const newestSeq = balls[0]?.seq ?? 0;
    if (newestSeq > prevTopSeqRef.current) {
      const added = balls.filter((b) => b.seq > prevTopSeqRef.current).length;
      prevTopSeqRef.current = newestSeq;
      if (isScrolledAway && added > 0) {
        setUnseenCount((prev) => prev + added);
      }
    } else {
      prevTopSeqRef.current = newestSeq;
    }
  }, [balls, isScrolledAway]);

  // Scroll both the page and the feed container to a referenced delivery when tapped from Ask/Recap
  useEffect(() => {
    if (!highlightedSeq) {
      return;
    }
    const rowEl = scrollRef.current?.querySelector<HTMLElement>(
      `[data-ball-seq="${highlightedSeq}"]`,
    );
    if (rowEl) {
      const prefersReduced =
        typeof window !== 'undefined' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      rowEl.scrollIntoView({
        behavior: prefersReduced ? 'auto' : 'smooth',
        block: 'center',
      });
      rowEl.focus({ preventScroll: true });
    }
  }, [highlightedSeq]);

  // Group deliveries by (edition, innings, over) for clean broadcast scanning
  const overGroups = useMemo(() => {
    const groups: Array<{
      key: string;
      edition: number;
      innings: number;
      over: number;
      items: BallFeedItem[];
    }> = [];
    for (const ball of balls) {
      const key = `${ball.edition}-${ball.innings}-${ball.over}`;
      const last = groups[groups.length - 1];
      if (last && last.key === key) {
        last.items.push(ball);
      } else {
        groups.push({
          key,
          edition: ball.edition,
          innings: ball.innings,
          over: ball.over,
          items: [ball],
        });
      }
    }
    return groups;
  }, [balls]);

  function handleScroll() {
    const el = scrollRef.current;
    if (!el) {
      return;
    }
    const away = el.scrollTop > 48;
    setIsScrolledAway(away);
    if (!away) {
      setUnseenCount(0);
    }
  }

  function jumpToLive() {
    const el = scrollRef.current;
    if (!el) {
      return;
    }
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollTo({ top: 0, behavior: prefersReduced ? 'auto' : 'smooth' });
    setUnseenCount(0);
    setIsScrolledAway(false);
    onClearHighlight?.();
  }

  return (
    <div className="relative">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-medium text-ink-secondary">
          {oversDisplay ? (
            <>
              Ball-by-ball commentary · Updated at{' '}
              <span className="font-semibold tabular-nums text-ink-primary">
                {oversDisplay} overs
              </span>
            </>
          ) : (
            'Ball-by-ball commentary'
          )}
        </p>

        <div className="flex items-center gap-2">
          {highlightedSeq !== null && (
            <button
              type="button"
              onClick={jumpToLive}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-accent/55 bg-accent/12 px-3.5 py-1 text-xs font-bold text-accent transition hover:bg-accent/20 active:scale-95"
            >
              Back to live
            </button>
          )}
          {isScrolledAway && (
            <button
              type="button"
              onClick={jumpToLive}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full bg-accent px-3.5 py-1 text-xs font-extrabold text-accent-ink shadow-card transition hover:bg-accent-hover active:scale-95"
            >
              <span aria-hidden="true">↑</span>
              <span>Jump to live{unseenCount > 0 ? ` (${unseenCount} new)` : ''}</span>
            </button>
          )}
        </div>
      </div>

      {balls.length === 0 ? (
        <div className="rounded-xl border border-dashed border-edge-strong bg-surface-muted/60 p-6 text-center">
          <p className="text-sm font-semibold text-ink-primary">Awaiting first delivery</p>
          <p className="mt-1 text-xs text-ink-secondary">
            Deliveries will appear here live as soon as play begins.
          </p>
        </div>
      ) : (
        /* position: relative on the scroll container keeps any positioned descendants strictly inside this scroll area */
        <div
          ref={scrollRef}
          onScroll={handleScroll}
          aria-label="Live ball-by-ball commentary feed"
          className="relative max-h-[540px] space-y-3 overflow-y-auto rounded-xl border border-edge bg-surface-muted/55 p-2.5 pr-2"
        >
          {overGroups.map((group) => (
            <section
              key={group.key}
              aria-label={`Innings ${group.innings}, Over ${group.over}`}
              className="overflow-hidden rounded-xl border border-edge bg-surface shadow-card"
            >
              <header className="flex items-center justify-between border-b border-edge-subtle bg-surface-muted/80 px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-secondary">
                <span>
                  Over {group.over} · Innings {group.innings}
                </span>
                <span className="tabular-nums text-ink-muted">
                  {group.items.length} {group.items.length === 1 ? 'delivery' : 'deliveries'}
                </span>
              </header>
              <div className="divide-y divide-edge-subtle">
                {group.items.map((ball) => {
                  const isHighlighted = highlightedSeq === ball.seq;
                  return (
                    <article
                      key={ball.seq}
                      data-ball-seq={ball.seq}
                      tabIndex={isHighlighted ? -1 : undefined}
                      className={`relative flex items-start gap-3 px-3 py-2.5 outline-none transition ${
                        isHighlighted
                          ? 'bg-accent/12 ring-2 ring-inset ring-accent'
                          : 'hover:bg-surface-muted/55'
                      }`}
                    >
                      <div className="pt-0.5">
                        <DeliveryChip
                          outcomeCode={ball.outcomeCode}
                          isWicket={ball.isWicket}
                          isBoundary={ball.isBoundary}
                          legalBall={ball.legalBall}
                        />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2 text-[11px] tabular-nums text-ink-muted">
                          <span className="font-semibold text-ink-secondary">
                            {formatDeliveryLabel(ball)}
                          </span>
                          {ball.commentarySource === 'ai' && (
                            <span className="rounded bg-surface-muted px-1.5 py-0.5 text-[10px] font-medium text-ink-secondary">
                              AI commentary
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 text-xs leading-relaxed text-ink-primary sm:text-sm">
                          {ball.commentaryText}
                        </p>
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}

      {/* Optional diagnostic disclosure — keeps raw sequence numbers available without cluttering fan copy */}
      <details className="mt-2.5 text-[11px] text-ink-muted">
        <summary className="cursor-pointer select-none hover:text-ink-primary">
          Technical stream details
        </summary>
        <p className="mt-1 tabular-nums text-ink-secondary">
          Latest contiguous sequence: #{lastContiguousSeq} · Loaded rows: {balls.length}
        </p>
      </details>
    </div>
  );
}
