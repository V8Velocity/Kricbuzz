import { useEffect, useMemo, useState } from 'react';
import {
  formatCompletedOvers,
  type InningsScorecardDetail,
  type MatchScorecardResponse,
  type Team,
} from '@krikbuzz/shared';
import { TeamFlag } from './BrandAndFlags';

export interface ScorecardPanelProps {
  scorecard: MatchScorecardResponse | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  teams: { home: Team; away: Team };
}

function formatStrikeRate(runs: number, balls: number): string {
  if (balls <= 0) {
    return '0.0';
  }
  return ((runs * 100) / balls).toFixed(1);
}

function formatEconomy(runsConceded: number, legalBalls: number): string {
  if (legalBalls <= 0) {
    return '0.00';
  }
  return ((runsConceded * 6) / legalBalls).toFixed(2);
}

export function ScorecardPanel({ scorecard, loading, error, onRetry, teams }: ScorecardPanelProps) {
  const inningsList = useMemo(() => scorecard?.innings ?? [], [scorecard?.innings]);
  const [selectedInnings, setSelectedInnings] = useState<number>(
    inningsList[inningsList.length - 1]?.inningsNumber ?? 1,
  );

  useEffect(() => {
    if (inningsList.length > 0 && !inningsList.some((i) => i.inningsNumber === selectedInnings)) {
      setSelectedInnings(inningsList[inningsList.length - 1]!.inningsNumber);
    }
  }, [inningsList, selectedInnings]);

  if (loading && !scorecard) {
    return (
      <div className="space-y-3" aria-busy="true">
        <div className="h-9 w-48 animate-pulse rounded-lg bg-surface-muted" />
        <div className="h-48 animate-pulse rounded-xl bg-surface-muted" />
        <div className="h-36 animate-pulse rounded-xl bg-surface-muted" />
      </div>
    );
  }

  if (error) {
    return (
      <div
        role="alert"
        className="rounded-xl border border-wicket/50 bg-wicket-soft p-5 text-sm text-wicket-ink"
      >
        <p className="font-semibold">Unable to load full scorecard</p>
        <p className="mt-1 text-xs opacity-90">{error}</p>
        <button
          type="button"
          onClick={onRetry}
          className="mt-3 min-h-[44px] rounded-lg bg-accent px-4 py-2 text-xs font-bold text-accent-ink transition hover:bg-accent-hover"
        >
          Retry
        </button>
      </div>
    );
  }

  if (!scorecard || inningsList.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-edge-strong bg-surface-muted/60 p-6 text-center text-xs text-ink-secondary">
        No innings data recorded for this edition yet.
      </div>
    );
  }

  const active: InningsScorecardDetail =
    inningsList.find((inn) => inn.inningsNumber === selectedInnings) ?? inningsList[0]!;

  const teamForCode = (code: string) => (teams.home.code === code ? teams.home : teams.away);
  const battingTeam = teamForCode(active.battingTeamCode);

  const activeBatters = active.batting.filter(
    (row) =>
      row.balls > 0 ||
      row.isOut ||
      row.playerId === active.strikerId ||
      row.playerId === active.nonStrikerId,
  );
  const didNotBat = active.batting.filter(
    (row) => !activeBatters.some((ab) => ab.playerId === row.playerId),
  );
  const activeBowlers = active.bowling.filter(
    (row) =>
      row.legalBalls > 0 || row.wides > 0 || row.noBalls > 0 || row.playerId === active.bowlerId,
  );

  return (
    <div className="space-y-5">
      {/* Innings selector */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          role="tablist"
          aria-label="Innings scorecard switcher"
          className="flex flex-wrap gap-2"
        >
          {inningsList.map((inn) => {
            const isSelected = inn.inningsNumber === active.inningsNumber;
            return (
              <button
                key={inn.inningsNumber}
                type="button"
                role="tab"
                aria-selected={isSelected}
                onClick={() => setSelectedInnings(inn.inningsNumber)}
                className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-semibold tabular-nums transition active:scale-[0.98] ${
                  isSelected
                    ? 'border-accent bg-accent/12 text-accent'
                    : 'border-edge bg-surface-muted/70 text-ink-secondary hover:border-edge-strong hover:text-ink-primary'
                }`}
              >
                <TeamFlag code={inn.battingTeamCode} size="sm" />
                <span>
                  {inn.battingTeamCode} {inn.runs}/{inn.wickets} ({inn.oversDisplay})
                </span>
              </button>
            );
          })}
        </div>
        <span className="text-[11px] tabular-nums text-ink-muted">
          Edition #{scorecard.edition} · As of seq #{scorecard.lastSeq}
        </span>
      </div>

      {/* Batting table */}
      <section aria-label={`${battingTeam.name} batting scorecard`}>
        <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-ink-secondary">
          {battingTeam.name} Batting
        </h3>
        <div className="overflow-x-auto rounded-xl border border-edge bg-surface">
          <table className="w-full min-w-[460px] border-collapse text-left text-xs tabular-nums">
            <thead>
              <tr className="border-b border-edge bg-surface-muted text-[11px] uppercase tracking-wider text-ink-secondary">
                <th scope="col" className="px-3 py-2.5 font-semibold">
                  Batter
                </th>
                <th scope="col" className="px-2 py-2.5 text-right font-semibold">
                  R
                </th>
                <th scope="col" className="px-2 py-2.5 text-right font-semibold">
                  B
                </th>
                <th scope="col" className="px-2 py-2.5 text-right font-semibold">
                  4s
                </th>
                <th scope="col" className="px-2 py-2.5 text-right font-semibold">
                  6s
                </th>
                <th scope="col" className="px-3 py-2.5 text-right font-semibold">
                  SR
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-edge-subtle">
              {activeBatters.map((row) => {
                const isOnStrike = active.status === 'live' && row.playerId === active.strikerId;
                const isNotOutCrease =
                  !row.isOut &&
                  (row.playerId === active.strikerId || row.playerId === active.nonStrikerId);
                return (
                  <tr
                    key={row.playerId}
                    className={isOnStrike ? 'bg-accent/[0.08]' : 'hover:bg-surface-muted/45'}
                  >
                    <td className="px-3 py-2.5">
                      <div className="font-semibold text-ink-primary">
                        {row.name}
                        {isOnStrike ? ' *' : ''}
                      </div>
                      <div className="text-[11px] text-ink-secondary">
                        {row.isOut
                          ? (row.dismissalText ?? 'out')
                          : isNotOutCrease
                            ? 'not out'
                            : 'did not bat'}
                      </div>
                    </td>
                    <td className="px-2 py-2.5 text-right font-bold text-ink-primary">
                      {row.runs}
                    </td>
                    <td className="px-2 py-2.5 text-right text-ink-secondary">{row.balls}</td>
                    <td className="px-2 py-2.5 text-right text-ink-secondary">{row.fours}</td>
                    <td className="px-2 py-2.5 text-right text-ink-secondary">{row.sixes}</td>
                    <td className="px-3 py-2.5 text-right text-ink-secondary">
                      {formatStrikeRate(row.runs, row.balls)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot className="border-t border-edge-strong bg-surface-muted/75 text-xs">
              <tr>
                <td className="px-3 py-2 text-ink-secondary">
                  Extras{' '}
                  <span className="text-[11px] text-ink-muted">
                    (w {active.extras.wide}, nb {active.extras.noBall}, b {active.extras.bye}, lb{' '}
                    {active.extras.legBye})
                  </span>
                </td>
                <td colSpan={5} className="px-3 py-2 text-right font-bold text-ink-primary">
                  {active.extras.total}
                </td>
              </tr>
              <tr className="border-t border-edge">
                <td className="px-3 py-2.5 font-bold text-ink-primary">Total</td>
                <td colSpan={5} className="px-3 py-2.5 text-right font-bold text-ink-primary">
                  {active.runs}/{active.wickets}{' '}
                  <span className="font-normal text-ink-secondary">({active.oversDisplay} ov)</span>
                </td>
              </tr>
            </tfoot>
          </table>
        </div>

        {didNotBat.length > 0 && (
          <p className="mt-2 text-xs text-ink-secondary">
            <span className="font-semibold text-ink-primary">Yet to bat: </span>
            {didNotBat.map((p) => p.name).join(', ')}
          </p>
        )}

        {active.fallOfWickets.length > 0 && (
          <div className="mt-3 rounded-xl border border-edge bg-surface-muted/65 p-3">
            <h4 className="text-[11px] font-bold uppercase tracking-wider text-ink-secondary">
              Fall of Wickets
            </h4>
            <div className="mt-2 flex flex-wrap gap-1.5 text-xs tabular-nums">
              {active.fallOfWickets.map((fow) => (
                <span
                  key={fow.seq}
                  className="rounded-lg border border-wicket/40 bg-wicket-soft px-2 py-1 text-wicket-ink"
                >
                  <strong>
                    {fow.runs}-{fow.wicketNumber}
                  </strong>{' '}
                  ({fow.playerName}, {fow.oversDisplay})
                </span>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Bowling table */}
      <section aria-label="Bowling scorecard">
        <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-ink-secondary">
          Bowling
        </h3>
        <div className="overflow-x-auto rounded-xl border border-edge bg-surface">
          <table className="w-full min-w-[440px] border-collapse text-left text-xs tabular-nums">
            <thead>
              <tr className="border-b border-edge bg-surface-muted text-[11px] uppercase tracking-wider text-ink-secondary">
                <th scope="col" className="px-3 py-2.5 font-semibold">
                  Bowler
                </th>
                <th scope="col" className="px-2 py-2.5 text-right font-semibold">
                  O
                </th>
                <th scope="col" className="px-2 py-2.5 text-right font-semibold">
                  M
                </th>
                <th scope="col" className="px-2 py-2.5 text-right font-semibold">
                  R
                </th>
                <th scope="col" className="px-2 py-2.5 text-right font-semibold">
                  W
                </th>
                <th scope="col" className="px-2 py-2.5 text-right font-semibold">
                  ECON
                </th>
                <th scope="col" className="px-3 py-2.5 text-right font-semibold">
                  WD/NB
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-edge-subtle">
              {activeBowlers.map((row) => {
                const isCurrent = active.status === 'live' && row.playerId === active.bowlerId;
                return (
                  <tr
                    key={row.playerId}
                    className={isCurrent ? 'bg-accent/[0.08]' : 'hover:bg-surface-muted/45'}
                  >
                    <td className="px-3 py-2.5 font-semibold text-ink-primary">
                      {row.name}
                      {isCurrent ? ' *' : ''}
                    </td>
                    <td className="px-2 py-2.5 text-right text-ink-secondary">
                      {formatCompletedOvers(row.legalBalls)}
                    </td>
                    <td className="px-2 py-2.5 text-right text-ink-secondary">{row.maidens}</td>
                    <td className="px-2 py-2.5 text-right text-ink-secondary">
                      {row.runsConceded}
                    </td>
                    <td className="px-2 py-2.5 text-right font-bold text-accent">{row.wickets}</td>
                    <td className="px-2 py-2.5 text-right text-ink-secondary">
                      {formatEconomy(row.runsConceded, row.legalBalls)}
                    </td>
                    <td className="px-3 py-2.5 text-right text-ink-muted">
                      {row.wides}/{row.noBalls}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
