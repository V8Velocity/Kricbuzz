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
      className="rounded-2xl border border-slate-800/90 bg-panel p-5 sm:p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-display text-2xl font-extrabold uppercase tracking-wide text-white">
            Edition #{edition} Leaderboard
          </h2>
          <p className="mt-0.5 text-xs text-slate-400">
            10 pts exact bucket · 3 pts adjacent bucket · Settled automatically at over completion
            (Phase 06).
          </p>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          className="rounded-lg border border-slate-700 bg-canvas px-3 py-1.5 text-xs font-semibold text-slate-200 hover:border-slate-500 hover:text-white"
        >
          Refresh
        </button>
      </div>

      {entries.length === 0 ? (
        <div className="mt-5 rounded-xl border border-dashed border-slate-800 bg-canvas/70 p-8 text-center">
          <p className="text-sm font-semibold text-slate-200">No settled predictions yet</p>
          <p className="mt-1 text-xs text-slate-400">
            Standings populate strictly from real settled fan predictions — no fabricated players or
            scores.
          </p>
        </div>
      ) : (
        <div className="mt-5 overflow-x-auto rounded-xl border border-slate-800 bg-canvas">
          <table className="w-full min-w-[340px] border-collapse text-left text-xs tabular-nums">
            <thead>
              <tr className="border-b border-slate-800 bg-panel/70 text-[11px] uppercase tracking-wider text-slate-400">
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
            <tbody className="divide-y divide-slate-800/70">
              {entries.map((entry) => {
                const isSelf = currentUser?.id === entry.userId;
                return (
                  <tr
                    key={entry.userId}
                    className={isSelf ? 'bg-limeAccent/10 font-semibold text-limeAccent' : ''}
                  >
                    <td className="px-3 py-2.5 font-bold">#{entry.rank}</td>
                    <td className="px-3 py-2.5">
                      {entry.name}
                      {isSelf ? ' (you)' : ''}
                    </td>
                    <td className="px-3 py-2.5 text-right">{entry.exactHits}</td>
                    <td className="px-3 py-2.5 text-right">{entry.totalPredictions}</td>
                    <td className="px-3 py-2.5 text-right font-bold text-white">{entry.points}</td>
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
