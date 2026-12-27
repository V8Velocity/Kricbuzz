import type { LeaderboardEntry, SanitizedUser } from '@krikbuzz/shared';

export interface LeaderboardPanelProps {
  entries: LeaderboardEntry[];
  edition: number;
  currentUser: SanitizedUser | null;
  onRefresh: () => void;
}

export function LeaderboardPanel({
  entries,
  edition,
  currentUser,
  onRefresh,
}: LeaderboardPanelProps) {
  return (
    <section
      aria-label="Prediction standings"
      className="rounded-2xl border border-edge bg-surface p-5 shadow-card sm:p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-display text-2xl font-extrabold uppercase tracking-wide text-ink-primary">
            Edition #{edition} Leaderboard
          </h2>
          <p className="mt-0.5 text-xs text-ink-secondary">
            10 pts exact bucket · 3 pts adjacent bucket · Settled automatically at over completion
            (Phase 06).
          </p>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          className="min-h-[44px] rounded-lg border border-edge bg-surface-muted px-3.5 py-1.5 text-xs font-semibold text-ink-primary transition hover:border-edge-strong hover:bg-surface-hover active:scale-95"
        >
          Refresh
        </button>
      </div>

      {entries.length === 0 ? (
        <div className="mt-5 rounded-xl border border-dashed border-edge-strong bg-surface-muted/60 p-8 text-center">
          <p className="text-sm font-semibold text-ink-primary">No settled predictions yet</p>
          <p className="mt-1 text-xs text-ink-secondary">
            Standings populate strictly from real settled fan predictions — no fabricated players or
            scores.
          </p>
        </div>
      ) : (
        <div className="mt-5 overflow-x-auto rounded-xl border border-edge bg-surface">
          <table className="w-full min-w-[340px] border-collapse text-left text-xs tabular-nums">
            <thead>
              <tr className="border-b border-edge bg-surface-muted text-[11px] uppercase tracking-wider text-ink-secondary">
                <th scope="col" className="px-3 py-2.5">
                  Rank
                </th>
                <th scope="col" className="px-3 py-2.5">
                  Fan
                </th>
                <th scope="col" className="px-3 py-2.5 text-right">
                  Exact
                </th>
                <th scope="col" className="px-3 py-2.5 text-right">
                  Picks
                </th>
                <th scope="col" className="px-3 py-2.5 text-right">
                  Pts
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-edge-subtle">
              {entries.map((entry) => {
                const isSelf = currentUser?.id === entry.userId;
                return (
                  <tr
                    key={entry.userId}
                    className={
                      isSelf ? 'bg-accent/12 font-semibold text-accent' : 'text-ink-secondary'
                    }
                  >
                    <td className="px-3 py-2.5 font-bold text-ink-primary">#{entry.rank}</td>
                    <td className="px-3 py-2.5 text-ink-primary">
                      {entry.name}
                      {isSelf ? ' (you)' : ''}
                    </td>
                    <td className="px-3 py-2.5 text-right">{entry.exactHits}</td>
                    <td className="px-3 py-2.5 text-right">{entry.totalPredictions}</td>
                    <td className="px-3 py-2.5 text-right font-bold text-ink-primary">
                      {entry.points}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
