import { useEffect, useRef, useState } from 'react';
import type { MatchSummary } from '@krikbuzz/shared';
import { DeliveryChip, TeamFlag } from './BrandAndFlags';

export interface ScoreboardHeroProps {
  match: MatchSummary;
  heroRef: React.RefObject<HTMLElement | null>;
  latestBallText?: string | null;
  onQuickPredictMobile?: () => void;
}

/**
 * Signature photographic stadium scoreboard — intentionally dark in BOTH Light and Dark themes
 * to anchor Krikbuzz Live's broadcast brand identity with high-contrast scrims behind player stats.
 */
export function ScoreboardHero({
  match,
  heroRef,
  latestBallText = null,
  onQuickPredictMobile,
}: ScoreboardHeroProps) {
  const { snapshot } = match;
  const [pulseActive, setPulseActive] = useState(false);
  const prevSeqRef = useRef<number>(match.lastSeq);

  useEffect(() => {
    if (match.lastSeq > prevSeqRef.current) {
      prevSeqRef.current = match.lastSeq;
      setPulseActive(true);
      const timer = window.setTimeout(() => setPulseActive(false), 780);
      return () => window.clearTimeout(timer);
    }
    prevSeqRef.current = match.lastSeq;
  }, [match.lastSeq]);

  const homeTeam = match.teams.home;
  const awayTeam = match.teams.away;
  const battingTeam = snapshot.battingTeamCode === homeTeam.code ? homeTeam : awayTeam;
  const bowlingTeam = snapshot.bowlingTeamCode === homeTeam.code ? homeTeam : awayTeam;
  const lastChip = snapshot.thisOver[snapshot.thisOver.length - 1] ?? null;

  return (
    <article
      ref={heroRef}
      aria-label={`${match.title} live scoreboard`}
      className="relative overflow-hidden rounded-2xl border border-[#1E293B] bg-[#0B1016] text-[#F8FAFC] shadow-hero dark:border-[#29333E]"
    >
      {/* Original night-stadium photography with guaranteed dark broadcast scrim */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0">
        <img
          src="/images/stadium-hero.jpg"
          alt=""
          className="h-full w-full object-cover object-center opacity-50"
        />
        <div
          className="absolute inset-0"
          style={{
            background:
              'linear-gradient(155deg, rgba(9,13,17,0.93) 0%, rgba(9,13,17,0.75) 42%, rgba(9,13,17,0.97) 100%)',
          }}
        />
      </div>

      <div className="relative z-10 p-4 sm:p-6">
        {/* Top Metadata Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-md border border-limeAccent/35 bg-limeAccent/15 px-2 py-0.5 font-bold uppercase tracking-wider text-limeAccent">
              {match.simulationLabel}
            </span>
            <span className="font-medium tabular-nums text-slate-300">
              Edition #{match.currentEdition}
            </span>
            {snapshot.freeHit && (
              <span className="rounded-md border border-amber-400/60 bg-amber-500/20 px-2 py-0.5 font-bold uppercase tracking-wider text-amber-200">
                Free Hit
              </span>
            )}
          </div>
          <span className="truncate text-slate-300">
            {match.venue.name}, {match.venue.city}
          </span>
        </div>

        {/* Core Scoreboard Row: both flags, bold scores, overs, last ball */}
        <div className="mt-4 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0">
            <div className="flex items-center gap-2.5">
              <TeamFlag code={battingTeam.code} size="lg" />
              <div className="min-w-0">
                <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                  <span className="font-display text-2xl font-extrabold uppercase tracking-wide text-white sm:text-3xl">
                    {battingTeam.name}
                  </span>
                  <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                    vs
                  </span>
                  <span className="inline-flex items-center gap-1.5 font-display text-lg font-bold uppercase tracking-wide text-slate-300 sm:text-xl">
                    <TeamFlag code={bowlingTeam.code} size="sm" />
                    {bowlingTeam.shortName}
                  </span>
                </div>
                {snapshot.firstInningsSummary && (
                  <p className="mt-0.5 text-xs font-medium tabular-nums text-slate-300">
                    1st Inn: {snapshot.firstInningsSummary.battingTeamCode}{' '}
                    {snapshot.firstInningsSummary.runs}/{snapshot.firstInningsSummary.wickets} (
                    {snapshot.firstInningsSummary.oversDisplay} ov)
                  </p>
                )}
              </div>
            </div>

            <p className="mt-3 text-sm font-medium text-slate-100">{snapshot.situationText}</p>
            {latestBallText && (
              <p className="mt-1.5 line-clamp-1 text-xs text-slate-300">
                <span className="font-semibold text-limeAccent">Latest:</span> {latestBallText}
              </p>
            )}
          </div>

          <div className="flex items-end justify-between gap-4 sm:flex-col sm:items-end">
            <div
              className={`rounded-xl px-2 py-0.5 tabular-nums ${
                pulseActive ? 'animate-score-pulse' : ''
              }`}
            >
              <div className="font-display text-5xl font-extrabold leading-none tracking-tight text-white sm:text-6xl">
                {snapshot.score.runs}
                <span className="text-slate-400">/</span>
                {snapshot.score.wickets}
              </div>
              <div className="mt-1 flex items-center gap-2 text-xs font-semibold text-slate-300 sm:justify-end">
                <span>({snapshot.score.oversDisplay} ov)</span>
                <span className="text-slate-500">·</span>
                <span>Inn {match.currentInnings}</span>
              </div>
            </div>

            {/* Instant 3-second Last Ball indicator */}
            {snapshot.lastDeliveryOutcome && (
              <div className="flex items-center gap-2 rounded-xl border border-white/15 bg-[#090D11]/90 px-2.5 py-1.5">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-300">
                  Last ball
                </span>
                <DeliveryChip
                  outcomeCode={snapshot.lastDeliveryOutcome}
                  isWicket={lastChip?.isWicket ?? snapshot.lastDeliveryOutcome.startsWith('W')}
                  isBoundary={
                    lastChip?.isBoundary ??
                    (snapshot.lastDeliveryOutcome === '4' || snapshot.lastDeliveryOutcome === '6')
                  }
                  legalBall={lastChip?.legalBall ?? true}
                  size="sm"
                  surface="dark"
                />
              </div>
            )}
          </div>
        </div>

        {/* Rate & Target Strip */}
        <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 border-y border-white/12 py-2.5 text-xs tabular-nums">
          <div className="flex items-center gap-1.5">
            <span className="uppercase tracking-wider text-slate-300">CRR</span>
            <span className="font-bold text-white">{snapshot.crr.toFixed(2)}</span>
          </div>
          {snapshot.rrr !== null && (
            <div className="flex items-center gap-1.5">
              <span className="uppercase tracking-wider text-slate-300">RRR</span>
              <span className="font-bold text-limeAccent">{snapshot.rrr.toFixed(2)}</span>
            </div>
          )}
          {snapshot.target !== null && (
            <div className="flex items-center gap-1.5">
              <span className="uppercase tracking-wider text-slate-300">Target</span>
              <span className="font-bold text-white">{snapshot.target}</span>
            </div>
          )}
          {snapshot.ballsRemaining !== null && (
            <div className="flex items-center gap-1.5">
              <span className="uppercase tracking-wider text-slate-300">Balls left</span>
              <span className="font-bold text-slate-100">{snapshot.ballsRemaining}</span>
            </div>
          )}

          {/* This Over chips */}
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 sm:justify-end">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-300">
              Over {snapshot.score.currentOver}:
            </span>
            {snapshot.thisOver.length === 0 ? (
              <span className="text-slate-300">Awaiting ball 1</span>
            ) : (
              snapshot.thisOver.map((chip) => (
                <DeliveryChip
                  key={chip.seq}
                  outcomeCode={chip.outcomeCode}
                  isWicket={chip.isWicket}
                  isBoundary={chip.isBoundary}
                  legalBall={chip.legalBall}
                  size="sm"
                  surface="dark"
                />
              ))
            )}
          </div>
        </div>

        {/* Current Batters & Bowler Broadcast Footer — strengthened dark scrim for crisp legibility */}
        <div className="mt-3.5 grid gap-2.5 sm:grid-cols-2">
          <div className="rounded-xl border border-white/15 bg-[#090D11]/90 px-3.5 py-2.5">
            <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-slate-300">
              <span>Batters</span>
              <span>
                R (B)<span className="hidden sm:inline"> · 4s/6s · SR</span>
              </span>
            </div>
            <ul className="mt-1.5 space-y-1 text-xs tabular-nums sm:text-sm">
              {snapshot.batters.map((batter) => (
                <li key={batter.playerId} className="flex items-center justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-1.5 truncate font-medium text-white">
                    <span className="truncate">{batter.name}</span>
                    {batter.onStrike && (
                      <span
                        className="inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-limeAccent"
                        title="On strike"
                        aria-label="On strike"
                      />
                    )}
                  </span>
                  <span className="shrink-0 text-slate-200">
                    <strong className="text-white">{batter.runs}</strong> ({batter.balls})
                    <span className="ml-2 hidden text-xs text-slate-300 sm:inline">
                      {batter.fours}/{batter.sixes} · {batter.strikeRate.toFixed(0)}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          </div>

          <div className="rounded-xl border border-white/15 bg-[#090D11]/90 px-3.5 py-2.5">
            <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-slate-300">
              <span>Bowler</span>
              <span>
                W/R (O)<span className="hidden sm:inline"> · ECON</span>
              </span>
            </div>
            <div className="mt-2 flex items-center justify-between gap-2 text-xs tabular-nums sm:text-sm">
              <span className="truncate font-medium text-white">{snapshot.bowler.name}</span>
              <span className="shrink-0 text-slate-200">
                <strong className="text-white">
                  {snapshot.bowler.wickets}/{snapshot.bowler.runsConceded}
                </strong>{' '}
                ({snapshot.bowler.overs})
                <span className="ml-2 hidden text-xs text-slate-300 sm:inline">
                  ECON {snapshot.bowler.economy.toFixed(2)}
                </span>
              </span>
            </div>
            <p className="mt-1 text-[11px] text-slate-300">
              Maidens: {snapshot.bowler.maidens} · Updated at {snapshot.score.oversDisplay} overs
            </p>
          </div>
        </div>

        {/* Mobile obvious next-over prediction entry right below scoreboard */}
        {onQuickPredictMobile && (
          <div className="mt-3 lg:hidden">
            <button
              type="button"
              onClick={onQuickPredictMobile}
              className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl border border-limeAccent/45 bg-limeAccent/15 px-3.5 py-2.5 text-left transition hover:bg-limeAccent/20 active:scale-[0.99]"
            >
              <div className="min-w-0">
                <p className="text-xs font-bold text-limeAccent">
                  {match.nextPrediction.open && match.nextPrediction.over !== null
                    ? `Predict Over ${match.nextPrediction.over} · 0-5 | 6-10 | 11+`
                    : 'Next-over prediction'}
                </p>
                <p className="truncate text-[11px] text-slate-200">
                  {match.nextPrediction.locksAt}
                </p>
              </div>
              <span className="shrink-0 rounded-lg bg-limeAccent px-2.5 py-1 text-xs font-extrabold text-[#090D11]">
                Pick
              </span>
            </button>
          </div>
        )}
      </div>
    </article>
  );
}

export function StickyMiniScore({
  match,
  visible,
  onJumpTop,
  onOpenPredict,
}: {
  match: MatchSummary;
  visible: boolean;
  onJumpTop: () => void;
  onOpenPredict: () => void;
}) {
  if (!visible) {
    return null;
  }

  const { snapshot } = match;
  const lastChip = snapshot.thisOver[snapshot.thisOver.length - 1] ?? null;

  return (
    <div
      role="region"
      aria-label="Pinned live mini score"
      className="fixed inset-x-0 top-14 z-20 border-b border-edge bg-surface/95 px-3 py-1.5 shadow-card backdrop-blur-md lg:hidden"
    >
      <div className="mx-auto flex max-w-[1280px] items-center justify-between gap-2">
        <button
          type="button"
          onClick={onJumpTop}
          className="flex min-h-[44px] min-w-0 items-center gap-2 text-left"
        >
          <TeamFlag code={snapshot.battingTeamCode} size="sm" />
          <span className="font-display text-lg font-extrabold tracking-wide text-ink-primary tabular-nums">
            {snapshot.battingTeamCode} {snapshot.score.runs}/{snapshot.score.wickets}
          </span>
          <span className="text-xs font-medium text-ink-secondary tabular-nums">
            ({snapshot.score.oversDisplay})
          </span>
          {snapshot.lastDeliveryOutcome && (
            <DeliveryChip
              outcomeCode={snapshot.lastDeliveryOutcome}
              isWicket={lastChip?.isWicket ?? false}
              isBoundary={lastChip?.isBoundary ?? false}
              legalBall={lastChip?.legalBall ?? true}
              size="sm"
            />
          )}
        </button>

        {match.nextPrediction.open && match.nextPrediction.over !== null && (
          <button
            type="button"
            onClick={onOpenPredict}
            className="min-h-[36px] shrink-0 rounded-lg bg-accent px-2.5 py-1 text-[11px] font-extrabold text-accent-ink transition hover:bg-accent-hover active:scale-95"
          >
            Ov {match.nextPrediction.over}
          </button>
        )}
      </div>
    </div>
  );
}
