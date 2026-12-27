import { useEffect, useRef, useState } from 'react';
import type { BallFeedItem } from '../lib/streamState';
import { DeliveryChip } from './BrandAndFlags';

export interface LiveFeedPanelProps {
  balls: BallFeedItem[];
  lastContiguousSeq: number;
}

export function LiveFeedPanel({ balls, lastContiguousSeq }: LiveFeedPanelProps) {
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
  }

  return (
    <div className="relative">
      <div className="mb-3 flex items-center justify-between gap-2">
        <p className="text-xs font-medium text-slate-400">
          Ordered ball-by-ball commentary · Latest contiguous seq{' '}
          <span className="font-semibold tabular-nums text-slate-200">#{lastContiguousSeq}</span>
        </p>
        {isScrolledAway && (
          <button
            type="button"
            onClick={jumpToLive}
            className="inline-flex items-center gap-1.5 rounded-full bg-limeAccent px-3 py-1 text-xs font-extrabold text-canvas shadow-md transition hover:brightness-105"
          >
            <span aria-hidden="true">↑</span>
            <span>Jump to live{unseenCount > 0 ? ` (${unseenCount} new)` : ''}</span>
          </button>
        )}
      </div>

      {balls.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-800 bg-canvas/70 p-6 text-center">
          <p className="text-sm font-semibold text-slate-200">Awaiting first delivery</p>
          <p className="mt-1 text-xs text-slate-400">
            No deliveries have been committed yet. Start the simulator worker (
            <code className="text-limeAccent">npm run dev:worker</code>) to watch live balls stream
            in real time.
          </p>
        </div>
      ) : (
        <div
          ref={scrollRef}
          onScroll={handleScroll}
          aria-label="Live ball-by-ball commentary feed"
          className="max-h-[540px] space-y-2 overflow-y-auto pr-1"
        >
          {balls.map((ball) => (
            <article
              key={ball.seq}
              className={`flex items-start gap-3 rounded-xl border px-3.5 py-3 transition ${
                ball.isWicket
                  ? 'border-[#E5484D]/50 bg-[#E5484D]/10'
                  : ball.isBoundary
                    ? 'border-limeAccent/35 bg-limeAccent/[0.06]'
                    : 'border-slate-800/90 bg-canvas/80'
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
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] tabular-nums text-slate-400">
                  <span className="font-semibold text-slate-300">
                    Inn {ball.innings} · Over {ball.over}.{ball.ballInOver}
                    {!ball.legalBall ? ' (extra)' : ''}
                  </span>
                  <div className="flex items-center gap-2">
                    <span className="rounded bg-slate-800/90 px-1.5 py-0.5 text-[10px] uppercase tracking-wider text-slate-300">
                      {ball.commentarySource === 'ai' ? 'AI' : 'Live'}
                    </span>
                    <span>#{ball.seq}</span>
                  </div>
                </div>
                <p className="mt-1 text-xs leading-relaxed text-slate-100 sm:text-sm">
                  {ball.commentaryText}
                </p>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
