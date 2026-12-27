import { useEffect, useState } from 'react';
import {
  WsServerEventSchema,
  type HealthResponse,
  type MatchSummary,
  type WsHelloEvent,
} from '@krikbuzz/shared';
import { buildMatchWsUrl, fetchHealth, fetchMatches } from './lib/api';

type WsConnectionState = 'connecting' | 'connected' | 'closed' | 'error';

export function App() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [matches, setMatches] = useState<MatchSummary[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [wsState, setWsState] = useState<WsConnectionState>('connecting');
  const [wsHello, setWsHello] = useState<WsHelloEvent | null>(null);

  useEffect(() => {
    const controller = new AbortController();

    async function load() {
      try {
        setLoading(true);
        setError(null);
        const [healthData, matchesData] = await Promise.all([
          fetchHealth(controller.signal),
          fetchMatches(controller.signal),
        ]);
        setHealth(healthData);
        setMatches(matchesData);
      } catch (err) {
        if (!controller.signal.aborted) {
          setError(err instanceof Error ? err.message : 'Unable to reach Krikbuzz Live API');
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    }

    void load();
    return () => controller.abort();
  }, []);

  const demoMatch = matches.find((m) => m.id === 'demo') ?? matches[0] ?? null;
  const demoMatchId = demoMatch?.id ?? null;
  const demoMatchSeq = demoMatch?.lastSeq ?? 0;

  useEffect(() => {
    if (!demoMatchId) {
      return;
    }

    setWsState('connecting');
    const socket = new WebSocket(buildMatchWsUrl(demoMatchId, demoMatchSeq));

    socket.addEventListener('open', () => {
      setWsState('connected');
    });

    socket.addEventListener('message', (event) => {
      try {
        const parsed = WsServerEventSchema.safeParse(JSON.parse(String(event.data)));
        if (parsed.success && parsed.data.type === 'hello') {
          setWsHello(parsed.data);
        }
      } catch {
        // Ignore unparseable frames in skeleton view
      }
    });

    socket.addEventListener('error', () => {
      setWsState('error');
    });

    socket.addEventListener('close', () => {
      setWsState((prev) => (prev === 'error' ? 'error' : 'closed'));
    });

    return () => {
      socket.close();
    };
  }, [demoMatchId, demoMatchSeq]);

  return (
    <div className="min-h-screen bg-canvas text-slate-100">
      <header className="border-b border-slate-800/80 bg-panel/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3">
          <div className="flex items-center gap-3">
            <svg aria-hidden="true" viewBox="0 0 36 36" className="h-8 w-8 shrink-0" fill="none">
              <rect width="36" height="36" rx="8" fill="#13191F" stroke="#273240" />
              <path
                d="M10 8H15L14 17.5L22.5 8H28L18.5 18L27 28H21L14 19.5L13 28H8L10 8Z"
                fill="#C5FF45"
              />
            </svg>
            <div>
              <span className="font-display text-xl font-bold tracking-wide text-white">
                KRIKBUZZ <span className="text-limeAccent">LIVE</span>
              </span>
              <p className="text-[11px] uppercase tracking-widest text-slate-400">
                Phase 01 · Walking Skeleton
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-700 bg-canvas px-2.5 py-1 text-slate-300">
              <span
                className={`h-2 w-2 rounded-full ${
                  health?.status === 'ok' ? 'bg-limeAccent' : 'bg-slate-500'
                }`}
              />
              API: {health?.status === 'ok' ? 'ok' : loading ? 'checking' : 'error'}
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-700 bg-canvas px-2.5 py-1 text-slate-300">
              <span
                className={`h-2 w-2 rounded-full ${
                  wsState === 'connected'
                    ? 'bg-limeAccent'
                    : wsState === 'connecting'
                      ? 'bg-amber-400'
                      : 'bg-wicketRed'
                }`}
              />
              WS: {wsState}
            </span>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-6">
        {loading && (
          <div className="rounded-xl border border-slate-800 bg-panel p-6 text-sm text-slate-300">
            Loading match centre from <code className="text-limeAccent">/api/matches</code>…
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="rounded-xl border border-red-500/40 bg-red-950/30 p-6 text-sm text-red-200"
          >
            <p className="font-semibold">Could not load live match data</p>
            <p className="mt-1 text-red-300/90">{error}</p>
          </div>
        )}

        {!loading && !error && !demoMatch && (
          <div className="rounded-xl border border-slate-800 bg-panel p-6 text-sm text-slate-300">
            No matches seeded yet. Run <code className="text-limeAccent">npm run db:seed</code> to
            seed the demo simulation.
          </div>
        )}

        {demoMatch && (
          <div className="grid gap-5 lg:grid-cols-3">
            <section className="space-y-5 lg:col-span-2">
              <article className="rounded-2xl border border-slate-800 bg-panel p-6">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="rounded bg-limeAccent/15 px-2 py-0.5 text-xs font-semibold uppercase tracking-wider text-limeAccent">
                      {demoMatch.simulationLabel}
                    </span>
                    <span className="text-xs text-slate-400">
                      Edition #{demoMatch.currentEdition} · Seq {demoMatch.lastSeq}
                    </span>
                  </div>
                  <span className="text-xs text-slate-400">
                    {demoMatch.venue.name}, {demoMatch.venue.city}
                  </span>
                </div>

                <div className="mt-4 flex flex-wrap items-end justify-between gap-4">
                  <div>
                    <h1 className="font-display text-3xl font-bold tracking-wide text-white">
                      {demoMatch.title}
                    </h1>
                    <p className="mt-1 text-sm text-slate-400">
                      {demoMatch.snapshot.situationText}
                    </p>
                  </div>
                  <div className="text-right tabular-nums">
                    <div className="font-display text-4xl font-bold text-white">
                      {demoMatch.snapshot.battingTeamCode} {demoMatch.snapshot.score.runs}/
                      {demoMatch.snapshot.score.wickets}
                    </div>
                    <div className="text-sm text-slate-400">
                      ({demoMatch.snapshot.score.oversDisplay} ov · Innings{' '}
                      {demoMatch.currentInnings} · CRR {demoMatch.snapshot.crr.toFixed(2)})
                    </div>
                  </div>
                </div>

                <div className="mt-5 grid gap-3 border-t border-slate-800 pt-4 sm:grid-cols-2">
                  <div className="rounded-lg bg-canvas/80 p-3">
                    <p className="text-[11px] uppercase tracking-wider text-slate-400">Batters</p>
                    <ul className="mt-2 space-y-1 text-sm tabular-nums">
                      {demoMatch.snapshot.batters.map((batter) => (
                        <li key={batter.playerId} className="flex justify-between">
                          <span className="text-slate-200">
                            {batter.name}
                            {batter.onStrike ? ' *' : ''}
                          </span>
                          <span className="text-slate-400">
                            {batter.runs} ({batter.balls})
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="rounded-lg bg-canvas/80 p-3">
                    <p className="text-[11px] uppercase tracking-wider text-slate-400">Bowler</p>
                    <div className="mt-2 flex items-center justify-between text-sm tabular-nums">
                      <span className="text-slate-200">{demoMatch.snapshot.bowler.name}</span>
                      <span className="text-slate-400">
                        {demoMatch.snapshot.bowler.overs}-{demoMatch.snapshot.bowler.maidens}-
                        {demoMatch.snapshot.bowler.runsConceded}-{demoMatch.snapshot.bowler.wickets}
                      </span>
                    </div>
                  </div>
                </div>
              </article>

              <article className="rounded-2xl border border-slate-800 bg-panel p-6">
                <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-300">
                  Seeded Playing XIs
                </h2>
                <div className="mt-4 grid gap-4 sm:grid-cols-2">
                  {[demoMatch.teams.home, demoMatch.teams.away].map((team) => (
                    <div
                      key={team.code}
                      className="rounded-xl border border-slate-800 bg-canvas p-4"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-white">
                          {team.name} ({team.code})
                        </span>
                        <span className="text-xs text-slate-400">
                          {team.players.length} players
                        </span>
                      </div>
                      <ol className="mt-3 space-y-1 text-xs text-slate-300">
                        {team.players.map((player) => (
                          <li key={player.id} className="flex justify-between">
                            <span>
                              {player.battingOrder}. {player.name}
                              {player.isCaptain ? ' (c)' : ''}
                              {player.isWicketKeeper ? ' (wk)' : ''}
                            </span>
                            <span className="text-slate-500">{player.role.replace('_', ' ')}</span>
                          </li>
                        ))}
                      </ol>
                    </div>
                  ))}
                </div>
              </article>
            </section>

            <aside className="space-y-5">
              <section className="rounded-2xl border border-slate-800 bg-panel p-5">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Server-Computed Next Prediction
                </h2>
                <div className="mt-3 space-y-2">
                  <p className="text-lg font-semibold text-white">
                    {demoMatch.nextPrediction.open && demoMatch.nextPrediction.over !== null
                      ? `How many runs in over ${demoMatch.nextPrediction.over}?`
                      : 'Prediction window closed'}
                  </p>
                  <p className="text-xs text-slate-400">{demoMatch.nextPrediction.locksAt}</p>
                  <div className="grid grid-cols-3 gap-2 pt-2">
                    {demoMatch.nextPrediction.buckets.map((bucket) => (
                      <div
                        key={bucket}
                        className="rounded-lg border border-slate-700 bg-canvas px-3 py-2 text-center text-sm font-semibold tabular-nums text-slate-200"
                      >
                        {bucket}
                      </div>
                    ))}
                  </div>
                  <p className="pt-2 text-xs text-slate-500">
                    Edition #{demoMatch.nextPrediction.edition} · Innings{' '}
                    {demoMatch.nextPrediction.innings} · Prediction submission activates in Phase
                    06.
                  </p>
                </div>
              </section>

              <section className="rounded-2xl border border-slate-800 bg-panel p-5">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Same-Origin WebSocket Handshake
                </h2>
                {wsHello ? (
                  <dl className="mt-3 space-y-1.5 text-xs tabular-nums">
                    <div className="flex justify-between">
                      <dt className="text-slate-400">Match ID</dt>
                      <dd className="text-slate-200">{wsHello.matchId}</dd>
                    </div>
                    <div className="flex justify-between">
                      <dt className="text-slate-400">Edition</dt>
                      <dd className="text-slate-200">{wsHello.edition}</dd>
                    </div>
                    <div className="flex justify-between">
                      <dt className="text-slate-400">Committed Seq</dt>
                      <dd className="text-limeAccent">{wsHello.lastSeq}</dd>
                    </div>
                    <div className="flex justify-between">
                      <dt className="text-slate-400">Server Time</dt>
                      <dd className="text-slate-300">{wsHello.serverTime}</dd>
                    </div>
                  </dl>
                ) : (
                  <p className="mt-3 text-xs text-slate-400">
                    Waiting for <code className="text-limeAccent">/ws</code> hello frame…
                  </p>
                )}
              </section>

              <section className="rounded-2xl border border-slate-800 bg-panel p-5">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Fan Chat &amp; Activity
                </h2>
                <p className="mt-2 text-xs text-slate-400">
                  No fan messages yet. Zero fabricated chat or viewer counts are seeded; live chat
                  and moderation are wired in Phase 07.
                </p>
              </section>
            </aside>
          </div>
        )}
      </main>
    </div>
  );
}
