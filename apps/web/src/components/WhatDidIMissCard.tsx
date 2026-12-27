import { useState } from 'react';
import type { InningsScoreSummary, WsSummaryEvent } from '@krikbuzz/shared';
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
  const isManual = recap.mode === 'manual_last_12';
  const legalLabel = `${recap.totalLegalBalls} legal ${recap.totalLegalBalls === 1 ? 'ball' : 'balls'}`;
  const headline = isManual
    ? `Last ${legalLabel} (${recap.totalDeliveries} ${recap.totalDeliveries === 1 ? 'delivery' : 'deliveries'}) · ${recap.totalRuns} ${recap.totalRuns === 1 ? 'run' : 'runs'} · ${recap.totalWickets} ${recap.totalWickets === 1 ? 'wicket' : 'wickets'}`
    : `While you were away: ${recap.totalDeliveries} ${recap.totalDeliveries === 1 ? 'delivery' : 'deliveries'} (${recap.totalLegalBalls} legal) · ${recap.totalRuns} ${recap.totalRuns === 1 ? 'run' : 'runs'} · ${recap.totalWickets} ${recap.totalWickets === 1 ? 'wicket' : 'wickets'}`;

  return (
    <section
      aria-label={isManual ? 'Recent legal balls recap' : 'What did I miss recap'}
      className="rounded-2xl border border-accent/45 bg-surface p-4 shadow-card"
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-wider text-accent">
            {isManual
              ? `Snapshot through ${recap.endingOversDisplay ?? 'current'} overs`
              : 'What did I miss?'}
          </p>
          <p className="mt-1 font-display text-2xl font-extrabold tracking-wide text-ink-primary tabular-nums">
            {headline}
          </p>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          className="min-h-[44px] rounded-lg border border-edge bg-surface-muted px-3 py-1.5 text-xs font-semibold text-ink-secondary transition hover:border-edge-strong hover:text-ink-primary active:scale-95"
        >
          Dismiss
        </button>
      </div>

      <div className="mt-3 space-y-2.5">
        {recap.segments.map((seg) => (
          <div
            key={`${seg.edition}-${seg.innings}`}
            className="rounded-xl border border-edge bg-surface-muted/70 p-3 text-xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 text-ink-secondary">
              <span className="font-semibold text-ink-primary">
                Innings {seg.innings} ({seg.battingTeamCode})
              </span>
              <span className="tabular-nums text-[11px] text-ink-muted">
                {seg.deliveriesCount} del ({seg.legalBalls} legal) · {seg.runs} runs · {seg.wickets}{' '}
                wkts
              </span>
            </div>

            {seg.moments.length > 0 ? (
              <div className="mt-2 flex flex-wrap gap-2">
                {seg.moments.map((m) => (
                  <button
                    key={m.seq}
                    type="button"
                    onClick={() => onSelectSeq(m.seq)}
                    className={`min-h-[44px] rounded-lg border px-3 py-1.5 text-xs font-bold transition active:scale-95 ${
                      m.kind === 'wicket'
                        ? 'border-wicket/65 bg-wicket-soft text-wicket-ink hover:border-wicket'
                        : 'border-boundary/45 bg-boundary-soft text-boundary-ink hover:border-boundary'
                    }`}
                  >
                    {m.outcomeCode} · Ball {m.overLabel}
                  </button>
                ))}
              </div>
            ) : (
              <p className="mt-1.5 text-[11px] text-ink-secondary">
                No wickets or boundaries in this interval.
              </p>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}

export function InningsHighlightsCard({
  summaries,
  firstInningsSummary,
  teamNames,
}: {
  summaries: WsSummaryEvent[];
  firstInningsSummary?: InningsScoreSummary | null;
  teamNames?: Record<string, string>;
}) {
  const [expanded, setExpanded] = useState(false);
  const [lang, setLang] = useState<'en' | 'hinglish'>('en');

  const activeSummary = summaries.find((s) => s.language === lang) ?? summaries[0] ?? null;
  if (!activeSummary) {
    return null;
  }

  const teamLabel = firstInningsSummary
    ? `${teamNames?.[firstInningsSummary.battingTeamCode] ?? firstInningsSummary.battingTeamCode} ${firstInningsSummary.runs}/${firstInningsSummary.wickets}`
    : `Innings ${activeSummary.innings}`;

  return (
    <section
      aria-label="Previous innings highlights"
      className="rounded-2xl border border-edge bg-surface px-4 py-3 shadow-card"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((prev) => !prev)}
          className="flex min-h-[44px] flex-1 items-center justify-between gap-3 text-left text-xs font-bold text-ink-primary transition hover:text-accent"
        >
          <span>
            {teamLabel} · {activeSummary.items.length} highlights
          </span>
          <span className="shrink-0 rounded-lg border border-edge bg-surface-muted px-2.5 py-1 text-[11px] font-semibold text-ink-secondary">
            {expanded ? 'Hide' : 'Show recap'}
          </span>
        </button>
      </div>

      {expanded && (
        <div className="mt-3 border-t border-edge pt-3">
          <div className="mb-2.5 flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-secondary">
              Innings {activeSummary.innings} summary
            </span>
            <div className="flex gap-2">
              {(['en', 'hinglish'] as const).map((code) => (
                <button
                  key={code}
                  type="button"
                  onClick={() => setLang(code)}
                  className={`min-h-[36px] rounded-lg px-2.5 py-1 text-xs font-bold transition ${
                    lang === code
                      ? 'bg-accent text-accent-ink'
                      : 'border border-edge bg-surface-muted text-ink-secondary hover:text-ink-primary'
                  }`}
                >
                  {code === 'en' ? 'English' : 'Hinglish'}
                </button>
              ))}
            </div>
          </div>

          <ol className="space-y-2 text-xs text-ink-primary">
            {activeSummary.items.map((item, idx) => (
              <li
                key={item.id}
                className="flex items-start gap-2.5 rounded-xl border border-edge bg-surface-muted/70 px-3 py-2"
              >
                <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-accent/15 text-[10px] font-extrabold text-accent">
                  {idx + 1}
                </span>
                <span className="leading-relaxed">{item.text}</span>
              </li>
            ))}
          </ol>
        </div>
      )}
    </section>
  );
}
