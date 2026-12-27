import { useEffect, useMemo, useState } from 'react';
import {
  formatCompletedOvers,
  type InningsScorecardDetail,
  type MatchScorecardResponse,
  type MatchSummary,
  type ScorecardOverSummary,
} from '@krikbuzz/shared';

export interface AnalysisPanelProps {
  match: MatchSummary;
  scorecard: MatchScorecardResponse | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
}

export interface OverChartPoint {
  over: number;
  runs: number;
  wickets: number;
  legalBalls: number;
  isLivePartial: boolean;
}

export function buildOverChartPoints(
  activeInnings: InningsScorecardDetail,
  _match?: MatchSummary,
): OverChartPoint[] {
  const points: OverChartPoint[] = activeInnings.overs.map((ov: ScorecardOverSummary) => ({
    over: ov.over,
    runs: ov.runs,
    wickets: ov.wickets,
    legalBalls: ov.legalBalls,
    isLivePartial: false,
  }));

  // Derive any in-progress partial over strictly from the SAME activeInnings snapshot
  // so bars, table, phase totals, and accessible summary NEVER mix two different sequence snapshots.
  const completedRuns = points.reduce((sum, p) => sum + p.runs, 0);
  const completedWickets = points.reduce((sum, p) => sum + p.wickets, 0);
  const completedLegalBalls = points.reduce((sum, p) => sum + p.legalBalls, 0);

  const remRuns = Math.max(0, activeInnings.runs - completedRuns);
  const remWickets = Math.max(0, activeInnings.wickets - completedWickets);
  const remLegalBalls = Math.max(0, activeInnings.legalBalls - completedLegalBalls);

  if (activeInnings.status === 'live' && (remRuns > 0 || remWickets > 0 || remLegalBalls > 0)) {
    const nextOverNum = (points[points.length - 1]?.over ?? 0) + 1;
    points.push({
      over: nextOverNum,
      runs: remRuns,
      wickets: remWickets,
      legalBalls: remLegalBalls,
      isLivePartial: true,
    });
  }

  return points.sort((a, b) => a.over - b.over);
}

export interface AnalysisViewModel {
  points: OverChartPoint[];
  phases: PhaseSummary[];
  totalRuns: number;
  totalWickets: number;
  totalLegalBalls: number;
  oversDisplay: string;
  isLagging: boolean;
  chartSummaryText: string;
}

/**
 * Produces one mathematically consistent view model from a single `activeInnings` snapshot
 * so the SVG bars, accessible `aria-label`/`<desc>`, visible/SR table, and phase breakdown
 * ALWAYS match each other exactly — even while a scorecard refresh is delayed in flight.
 */
export function buildAnalysisViewModel(
  activeInnings: InningsScorecardDetail,
  match: MatchSummary,
  scorecardLastSeq?: number,
): AnalysisViewModel {
  const points = buildOverChartPoints(activeInnings, match);
  const phases = computePhaseBreakdown(points);
  const totalRuns = points.reduce((sum, p) => sum + p.runs, 0);
  const totalWickets = points.reduce((sum, p) => sum + p.wickets, 0);
  const totalLegalBalls = points.reduce((sum, p) => sum + p.legalBalls, 0);
  const oversDisplay = formatCompletedOvers(totalLegalBalls);

  const isLagging =
    scorecardLastSeq !== undefined &&
    activeInnings.inningsNumber === match.currentInnings &&
    scorecardLastSeq < match.lastSeq;

  const chartSummaryText =
    points.length === 0
      ? `Runs per over chart for ${activeInnings.battingTeamCode}: no overs bowled yet.`
      : `Runs per over chart for ${activeInnings.battingTeamCode} through ${oversDisplay} overs: ${totalRuns}/${totalWickets} across ${points.length} over(s). Highest over: ${Math.max(...points.map((p) => p.runs))} runs.`;

  return {
    points,
    phases,
    totalRuns,
    totalWickets,
    totalLegalBalls,
    oversDisplay,
    isLagging,
    chartSummaryText,
  };
}

export interface PhaseSummary {
  label: string;
  oversCount: number;
  legalBalls: number;
  oversDisplay: string;
  runs: number;
  wickets: number;
  runRate: number | null;
}

export function computePhaseBreakdown(points: OverChartPoint[]): PhaseSummary[] {
  const summarize = (minOver: number, maxOver: number) => {
    const slice = points.filter((p) => p.over >= minOver && p.over <= maxOver);
    const runs = slice.reduce((s, p) => s + p.runs, 0);
    const wickets = slice.reduce((s, p) => s + p.wickets, 0);
    const legalBalls = slice.reduce((s, p) => s + p.legalBalls, 0);
    return {
      oversCount: slice.length,
      legalBalls,
      oversDisplay: formatCompletedOvers(legalBalls),
      runs,
      wickets,
      runRate: legalBalls > 0 ? Number(((6 * runs) / legalBalls).toFixed(2)) : null,
    };
  };
  return [
    { label: 'Powerplay (1–6)', ...summarize(1, 6) },
    { label: 'Middle (7–15)', ...summarize(7, 15) },
    { label: 'Death (16–20)', ...summarize(16, 20) },
  ];
}

export function AnalysisPanel({ match, scorecard, loading, error, onRetry }: AnalysisPanelProps) {
  const inningsList = useMemo(() => scorecard?.innings ?? [], [scorecard?.innings]);
  const [selectedInnings, setSelectedInnings] = useState<number>(
    inningsList[inningsList.length - 1]?.inningsNumber ?? match.currentInnings,
  );
  const [showTable, setShowTable] = useState(false);

  useEffect(() => {
    if (inningsList.length > 0 && !inningsList.some((i) => i.inningsNumber === selectedInnings)) {
      setSelectedInnings(inningsList[inningsList.length - 1]!.inningsNumber);
    }
  }, [inningsList, selectedInnings]);

  if (loading && !scorecard) {
    return <div className="h-56 animate-pulse rounded-xl bg-slate-800/60" aria-busy="true" />;
  }

  if (error) {
    return (
      <div
        role="alert"
        className="rounded-xl border border-[#E5484D]/50 bg-red-950/30 p-5 text-sm text-red-200"
      >
        <p className="font-semibold">Unable to load match analysis</p>
        <p className="mt-1 text-xs text-red-300/90">{error}</p>
        <button
          type="button"
          onClick={onRetry}
          className="mt-3 rounded-lg bg-limeAccent px-3 py-1.5 text-xs font-bold text-canvas"
        >
          Retry
        </button>
      </div>
    );
  }

  const activeInnings =
    inningsList.find((i) => i.inningsNumber === selectedInnings) ?? inningsList[0] ?? null;

  if (!activeInnings) {
    return (
      <div className="rounded-xl border border-dashed border-slate-800 bg-canvas/70 p-6 text-center text-xs text-slate-400">
        Analysis activates once deliveries are bowled.
      </div>
    );
  }

  const viewModel = buildAnalysisViewModel(activeInnings, match, scorecard?.lastSeq);
  const { points, phases, oversDisplay, isLagging, chartSummaryText, totalRuns, totalWickets } =
    viewModel;
  const maxRuns = Math.max(12, ...points.map((p) => p.runs));

  // SVG chart geometry (clean 20-over scale)
  const chartWidth = 640;
  const chartHeight = 216;
  const padLeft = 32;
  const padRight = 12;
  const padTop = 38;
  const padBottom = 26;
  const plotWidth = chartWidth - padLeft - padRight;
  const plotHeight = chartHeight - padTop - padBottom;
  const slotWidth = plotWidth / 20;
  const barWidth = Math.max(10, slotWidth - 8);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex gap-2">
          {inningsList.map((inn) => (
            <button
              key={inn.inningsNumber}
              type="button"
              onClick={() => setSelectedInnings(inn.inningsNumber)}
              className={`rounded-lg border px-2.5 py-1 text-xs font-semibold transition ${
                inn.inningsNumber === activeInnings.inningsNumber
                  ? 'border-limeAccent bg-limeAccent/15 text-limeAccent'
                  : 'border-slate-700 bg-canvas text-slate-300'
              }`}
            >
              Inn {inn.inningsNumber}: {inn.battingTeamCode}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => setShowTable((prev) => !prev)}
          aria-expanded={showTable}
          className="rounded-lg border border-slate-700 bg-canvas px-2.5 py-1 text-xs font-semibold text-slate-300 hover:border-slate-500 hover:text-white"
        >
          {showTable ? 'Hide text table' : 'View text table'}
        </button>
      </div>

      {/* Runs per Over Bar Chart + Wicket markers */}
      <section className="rounded-xl border border-slate-800 bg-canvas p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-200">
              Runs per Over &amp; Wickets
            </h3>
            <span className="text-[11px] tabular-nums text-slate-400">
              {activeInnings.battingTeamCode} {totalRuns}/{totalWickets} ({oversDisplay} ov)
              {isLagging ? ' · updating…' : ''}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-400">
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-sm bg-limeAccent" /> 11+ runs
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-sm bg-sky-400" /> 6–10 runs
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-sm bg-slate-500" /> 0–5 runs
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="inline-block h-2.5 w-2.5 rotate-45 bg-[#E5484D]" /> Wicket
            </span>
          </div>
        </div>

        {points.length === 0 ? (
          <p className="py-10 text-center text-xs text-slate-400">
            No deliveries bowled in Innings {activeInnings.inningsNumber} yet. Bars appear live as
            each over progresses.
          </p>
        ) : (
          <div className="w-full overflow-x-auto">
            <svg
              role="img"
              aria-label={chartSummaryText}
              viewBox={`0 0 ${chartWidth} ${chartHeight}`}
              className="h-auto w-full min-w-[460px]"
            >
              <title>Runs per over and wickets chart</title>
              <desc>{chartSummaryText}</desc>

              {/* Horizontal guide lines */}
              {[0, Math.round(maxRuns / 2), maxRuns].map((tick) => {
                const y = padTop + plotHeight - (tick / maxRuns) * plotHeight;
                return (
                  <g key={tick}>
                    <line
                      x1={padLeft}
                      y1={y}
                      x2={chartWidth - padRight}
                      y2={y}
                      stroke="#1E293B"
                      strokeDasharray="3 3"
                    />
                    <text x={padLeft - 6} y={y + 4} textAnchor="end" fill="#94A3B8" fontSize="10">
                      {tick}
                    </text>
                  </g>
                );
              })}

              {/* 20 over slots */}
              {Array.from({ length: 20 }, (_, idx) => {
                const overNum = idx + 1;
                const point = points.find((p) => p.over === overNum);
                const xCenter = padLeft + idx * slotWidth + slotWidth / 2;
                const barX = xCenter - barWidth / 2;

                const barHeight = point ? Math.max(3, (point.runs / maxRuns) * plotHeight) : 0;
                const barY = padTop + plotHeight - barHeight;
                const fillColor = !point
                  ? 'transparent'
                  : point.runs >= 11
                    ? '#C5FF45'
                    : point.runs >= 6
                      ? '#38BDF8'
                      : '#64748B';

                return (
                  <g key={overNum}>
                    {point && (
                      <>
                        <rect
                          x={barX}
                          y={barY}
                          width={barWidth}
                          height={barHeight}
                          rx={3}
                          fill={fillColor}
                          fillOpacity={point.isLivePartial ? 0.65 : 0.95}
                        />
                        <text
                          x={xCenter}
                          y={barY - 6}
                          textAnchor="middle"
                          fill="#E2E8F0"
                          fontSize="9.5"
                          fontWeight="600"
                        >
                          {point.runs}
                        </text>
                        {point.wickets > 0 &&
                          Array.from({ length: Math.min(point.wickets, 3) }, (_, wIdx) => {
                            const wy = Math.max(8, barY - 24 - wIdx * 10);
                            return (
                              <polygon
                                key={wIdx}
                                points={`${xCenter},${wy - 4} ${xCenter + 4},${wy} ${xCenter},${wy + 4} ${xCenter - 4},${wy}`}
                                fill="#E5484D"
                              />
                            );
                          })}
                      </>
                    )}
                    <text
                      x={xCenter}
                      y={chartHeight - 8}
                      textAnchor="middle"
                      fill={point ? '#CBD5E1' : '#475569'}
                      fontSize="10"
                    >
                      {overNum}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>
        )}

        {/* Screen-reader always-present text equivalent + optional visible table */}
        <div className={showTable ? 'mt-4 overflow-x-auto' : 'sr-only'}>
          <table className="w-full border-collapse text-left text-xs tabular-nums">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400">
                <th scope="col" className="px-2 py-1.5">
                  Over
                </th>
                <th scope="col" className="px-2 py-1.5 text-right">
                  Runs
                </th>
                <th scope="col" className="px-2 py-1.5 text-right">
                  Wickets
                </th>
                <th scope="col" className="px-2 py-1.5 text-right">
                  Status
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {points.map((p) => (
                <tr key={p.over}>
                  <td className="px-2 py-1.5 text-slate-200">Over {p.over}</td>
                  <td className="px-2 py-1.5 text-right font-semibold text-white">{p.runs}</td>
                  <td className="px-2 py-1.5 text-right text-red-300">{p.wickets}</td>
                  <td className="px-2 py-1.5 text-right text-slate-400">
                    {p.isLivePartial ? 'In progress' : 'Completed'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Phase Breakdown from real overs */}
      <section aria-label="Phase breakdown" className="grid gap-3 sm:grid-cols-3">
        {phases.map((phase) => (
          <div key={phase.label} className="rounded-xl border border-slate-800 bg-canvas p-3.5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              {phase.label}
            </p>
            {phase.oversCount === 0 ? (
              <p className="mt-2 text-xs text-slate-500">Not started</p>
            ) : (
              <div className="mt-2 flex items-baseline justify-between tabular-nums">
                <span className="font-display text-2xl font-bold text-white">
                  {phase.runs}/{phase.wickets}
                </span>
                <span className="text-xs text-slate-400">
                  {phase.oversDisplay} ov · RR{' '}
                  {phase.runRate !== null ? phase.runRate.toFixed(2) : '—'}
                </span>
              </div>
            )}
          </div>
        ))}
      </section>
    </div>
  );
}
