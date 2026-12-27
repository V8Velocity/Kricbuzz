import { useState } from 'react';
import type { WsSummaryEvent } from '@krikbuzz/shared';
import type { MissedRecap } from '../lib/recap';

export function WhatDidIMissCard({
  recap,
  onDismiss,
  onSelectSeq,
}: {
  recap: MissedRecap;
  onDismiss: () => void;
  onSelectSeq: (seq: number) => void;
}) {
  return (
    <section
      aria-label="What did I miss recap"
      className="rounded-2xl border border-limeAccent/45 bg-panel p-4 shadow-lg"
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-wider text-limeAccent">
            {recap.mode === 'manual_last_12' ? 'Recent 12-ball recap' : 'What did I miss?'}
          </p>
          <p className="mt-1 font-display text-2xl font-extrabold tracking-wide text-white tabular-nums">
            Away for {recap.totalDeliveries}{' '}
            {recap.totalDeliveries === 1 ? 'delivery' : 'deliveries'} ({recap.totalLegalBalls}{' '}
            legal) · {recap.totalRuns} {recap.totalRuns === 1 ? 'run' : 'runs'} ·{' '}
            {recap.totalWickets} {recap.totalWickets === 1 ? 'wicket' : 'wickets'}
          </p>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          className="rounded-lg border border-slate-700 bg-canvas px-2.5 py-1 text-xs font-semibold text-slate-300 hover:text-white"
        >
          Dismiss
        </button>
      </div>

      <div className="mt-3 space-y-2.5">
        {recap.segments.map((seg) => (
          <div
            key={`${seg.edition}-${seg.innings}`}
            className="rounded-xl border border-slate-800 bg-canvas/90 p-3 text-xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 text-slate-300">
              <span className="font-semibold text-white">
                Edition #{seg.edition} · Innings {seg.innings} ({seg.battingTeamCode})
              </span>
              <span className="tabular-nums text-[11px] text-slate-400">
                {seg.deliveriesCount} del ({seg.legalBalls} legal) · {seg.runs} runs · {seg.wickets}{' '}
                wkts · seq #{seg.startSeq}–#{seg.endSeq}
              </span>
            </div>

            {seg.moments.length > 0 ? (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {seg.moments.map((m) => (
                  <button
                    key={m.seq}
                    type="button"
                    onClick={() => onSelectSeq(m.seq)}
                    className={`rounded-lg border px-2 py-1 text-[11px] font-bold transition ${
                      m.kind === 'wicket'
                        ? 'border-[#E5484D]/70 bg-[#E5484D]/20 text-red-100 hover:bg-[#E5484D]/30'
                        : 'border-limeAccent/45 bg-limeAccent/10 text-limeAccent hover:bg-limeAccent/20'
                    }`}
                  >
                    {m.outcomeCode} · Ov {m.overLabel} (#{m.seq})
                  </button>
                ))}
              </div>
            ) : (
              <p className="mt-1.5 text-[11px] text-slate-400">
                No wickets or boundaries in this interval.
              </p>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}

export function InningsHighlightsCard({ summaries }: { summaries: WsSummaryEvent[] }) {
  const [lang, setLang] = useState<'en' | 'hinglish'>('en');

  const activeSummary =
    summaries.find((s) => s.language === lang) ?? summaries[0] ?? null;

  if (!activeSummary) {
    return null;
  }

  return (
    <section
      aria-label="Innings highlights"
      className="rounded-2xl border border-slate-800/90 bg-panel p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-wider text-limeAccent">
            Innings {activeSummary.innings} Highlights · Edition #{activeSummary.edition}
          </p>
        </div>
        <div className="flex gap-1">
          {(['en', 'hinglish'] as const).map((code) => (
            <button
              key={code}
              type="button"
              onClick={() => setLang(code)}
              className={`rounded-lg px-2 py-1 text-[11px] font-bold ${
                lang === code
                  ? 'bg-limeAccent text-canvas'
                  : 'border border-slate-700 bg-canvas text-slate-300'
              }`}
            >
              {code === 'en' ? 'English' : 'Hinglish'}
            </button>
          ))}
        </div>
      </div>

      <ol className="mt-3 space-y-2 text-xs text-slate-200">
        {activeSummary.items.map((item, idx) => (
          <li
            key={item.id}
            className="flex items-start gap-2.5 rounded-xl border border-slate-800 bg-canvas px-3 py-2"
          >
            <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-limeAccent/15 text-[10px] font-extrabold text-limeAccent">
              {idx + 1}
            </span>
            <span className="leading-relaxed">{item.text}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}
