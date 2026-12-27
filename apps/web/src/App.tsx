import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  WsServerEventSchema,
  type AuthResponse,
  type ChatMessage,
  type HealthResponse,
  type MatchSummary,
  type PredictionBucket,
  type PredictionRecord,
  type SanitizedUser,
  type WsHelloEvent,
} from '@krikbuzz/shared';
import { AuthDialog, type AuthDialogMode } from './components/AuthDialog';
import {
  ApiClientError,
  buildMatchWsUrl,
  fetchChatMessages,
  fetchHealth,
  fetchMatchById,
  fetchMatches,
  fetchMe,
  logout,
  postChatMessage,
  submitPrediction,
} from './lib/api';
import {
  clearAuthToken,
  clearChatDraft,
  clearPredictionDraft,
  evaluatePredictionDraft,
  loadAuthToken,
  loadChatDraft,
  loadPredictionDraft,
  saveAuthToken,
  saveChatDraft,
  savePredictionDraft,
  type ChatDraft,
  type PredictionDraft,
  type PredictionDraftEvaluation,
} from './lib/drafts';

type WsConnectionState = 'connecting' | 'connected' | 'closed' | 'error';

export function App() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [matches, setMatches] = useState<MatchSummary[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [wsState, setWsState] = useState<WsConnectionState>('connecting');
  const [wsHello, setWsHello] = useState<WsHelloEvent | null>(null);

  // Auth state (optional for watching; required for predictions & posting chat)
  const [authToken, setAuthToken] = useState<string | null>(() => loadAuthToken());
  const [currentUser, setCurrentUser] = useState<SanitizedUser | null>(null);
  const [authDialogOpen, setAuthDialogOpen] = useState(false);
  const [authDialogMode, setAuthDialogMode] = useState<AuthDialogMode>('login');
  const [authContextNotice, setAuthContextNotice] = useState<string | null>(null);

  // Prediction state & guest draft preservation
  const [selectedBucket, setSelectedBucket] = useState<PredictionBucket | null>(null);
  const [pendingPredictionDraft, setPendingPredictionDraft] = useState<PredictionDraft | null>(() =>
    loadPredictionDraft(),
  );
  const [predictionEvaluation, setPredictionEvaluation] =
    useState<PredictionDraftEvaluation | null>(null);
  const [lockedPrediction, setLockedPrediction] = useState<PredictionRecord | null>(null);
  const [predictionFeedback, setPredictionFeedback] = useState<string | null>(null);
  const [predictionSubmitting, setPredictionSubmitting] = useState(false);

  // Chat state & guest draft preservation
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatText, setChatText] = useState<string>(() => loadChatDraft()?.text ?? '');
  const [pendingChatDraft, setPendingChatDraft] = useState<ChatDraft | null>(() => loadChatDraft());
  const [chatConfirmPending, setChatConfirmPending] = useState(false);
  const [chatFeedback, setChatFeedback] = useState<string | null>(null);
  const [chatSubmitting, setChatSubmitting] = useState(false);

  // Initial public match load (never blocked by authentication)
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

  // Restore saved session if present
  useEffect(() => {
    if (!authToken) {
      setCurrentUser(null);
      return;
    }

    const controller = new AbortController();
    fetchMe(authToken, controller.signal)
      .then((user) => {
        if (!controller.signal.aborted) {
          setCurrentUser(user);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          clearAuthToken();
          setAuthToken(null);
          setCurrentUser(null);
        }
      });

    return () => controller.abort();
  }, [authToken]);

  const demoMatch = matches.find((m) => m.id === 'demo') ?? matches[0] ?? null;
  const demoMatchId = demoMatch?.id ?? null;
  const demoMatchSeq = demoMatch?.lastSeq ?? 0;

  // Load public chat history for the active match
  useEffect(() => {
    if (!demoMatchId) {
      return;
    }
    const controller = new AbortController();
    fetchChatMessages(demoMatchId, controller.signal)
      .then((messages) => {
        if (!controller.signal.aborted) {
          setChatMessages(messages);
        }
      })
      .catch(() => {
        // Non-fatal in skeleton view
      });
    return () => controller.abort();
  }, [demoMatchId]);

  // Native same-origin WebSocket stream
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

  const openAuthModal = useCallback((mode: AuthDialogMode, notice: string | null = null) => {
    setAuthDialogMode(mode);
    setAuthContextNotice(notice);
    setAuthDialogOpen(true);
  }, []);

  const handleAuthenticated = useCallback(
    async (auth: AuthResponse) => {
      saveAuthToken(auth.token);
      setAuthToken(auth.token);
      setCurrentUser(auth.user);
      setAuthDialogOpen(false);
      setAuthContextNotice(null);

      // Recheck any preserved prediction draft against authoritative server state; NEVER auto-submit or change overs.
      const savedPred = pendingPredictionDraft ?? loadPredictionDraft();
      if (savedPred) {
        try {
          const latestMatch = await fetchMatchById(savedPred.matchId);
          setMatches((prev) =>
            prev.map((item) => (item.id === latestMatch.id ? latestMatch : item)),
          );
          const evaluation = evaluatePredictionDraft(savedPred, latestMatch);
          setPredictionEvaluation(evaluation);
          setSelectedBucket(savedPred.bucket);
          if (evaluation.status === 'closed') {
            clearPredictionDraft();
            setPendingPredictionDraft(null);
          }
        } catch {
          setPredictionFeedback(
            'Signed in, but could not verify whether your drafted over is still open. Please check and retry.',
          );
        }
      }

      // Preserve any guest chat draft and require explicit user confirmation before sending.
      const savedChat = pendingChatDraft ?? loadChatDraft();
      if (savedChat && savedChat.text.trim().length > 0) {
        setChatText(savedChat.text);
        setPendingChatDraft(savedChat);
        setChatConfirmPending(true);
      }
    },
    [pendingPredictionDraft, pendingChatDraft],
  );

  async function handleSignOut() {
    if (authToken) {
      try {
        await logout(authToken);
      } catch {
        // Clear local state regardless
      }
    }
    clearAuthToken();
    setAuthToken(null);
    setCurrentUser(null);
    setPredictionEvaluation(null);
    setChatConfirmPending(false);
  }

  async function executePredictionSubmit(draft: PredictionDraft) {
    if (!authToken) {
      return;
    }
    setPredictionSubmitting(true);
    setPredictionFeedback(null);
    try {
      const record = await submitPrediction(draft.matchId, authToken, {
        innings: draft.innings,
        over: draft.over,
        bucket: draft.bucket,
        edition: draft.edition,
      });
      setLockedPrediction(record);
      setPredictionEvaluation(null);
      setPendingPredictionDraft(null);
      clearPredictionDraft();
      setPredictionFeedback(
        `Locked "${record.bucket}" for Innings ${record.innings}, Over ${record.over} (Edition #${record.edition}).`,
      );
    } catch (err) {
      setPredictionFeedback(
        err instanceof ApiClientError ? err.message : 'Unable to lock prediction.',
      );
      setPredictionEvaluation(null);
      setPendingPredictionDraft(null);
      clearPredictionDraft();
    } finally {
      setPredictionSubmitting(false);
    }
  }

  async function handlePredictionAction() {
    if (!demoMatch || !selectedBucket) {
      return;
    }
    const next = demoMatch.nextPrediction;
    if (!next.open || next.over === null) {
      setPredictionFeedback('No prediction over is currently open.');
      return;
    }

    const draft: PredictionDraft = {
      matchId: demoMatch.id,
      edition: next.edition,
      innings: next.innings,
      over: next.over,
      bucket: selectedBucket,
    };

    if (!currentUser || !authToken) {
      savePredictionDraft(draft);
      setPendingPredictionDraft(draft);
      setPredictionEvaluation(null);
      openAuthModal(
        'login',
        `Saved your Over ${draft.over} (${draft.bucket}) pick. Sign in to recheck if Over ${draft.over} is still open and confirm.`,
      );
      return;
    }

    await executePredictionSubmit(draft);
  }

  async function executeChatSend(matchId: string, text: string) {
    if (!authToken) {
      return;
    }
    setChatSubmitting(true);
    setChatFeedback(null);
    try {
      const created = await postChatMessage(matchId, authToken, text);
      setChatMessages((prev) => [...prev, created]);
      setChatText('');
      setPendingChatDraft(null);
      setChatConfirmPending(false);
      clearChatDraft();
    } catch (err) {
      setChatFeedback(err instanceof ApiClientError ? err.message : 'Unable to send message.');
    } finally {
      setChatSubmitting(false);
    }
  }

  async function handleChatSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!demoMatch) {
      return;
    }
    const trimmed = chatText.trim();
    if (!trimmed) {
      return;
    }

    if (!currentUser || !authToken) {
      const draft: ChatDraft = { matchId: demoMatch.id, text: trimmed };
      saveChatDraft(draft);
      setPendingChatDraft(draft);
      setChatConfirmPending(false);
      openAuthModal(
        'login',
        'Your chat message draft is saved. Sign in to review and confirm sending it.',
      );
      return;
    }

    await executeChatSend(demoMatch.id, trimmed);
  }

  return (
    <div className="min-h-screen bg-canvas text-slate-100">
      <header className="border-b border-slate-800/80 bg-panel/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3">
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
                Phase 02 · Auth &amp; Roles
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

            {currentUser ? (
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-limeAccent/35 bg-limeAccent/10 px-3 py-1 font-medium text-limeAccent">
                  {currentUser.name}
                  <span className="rounded bg-canvas/80 px-1.5 py-0.5 text-[10px] uppercase tracking-wider text-slate-200">
                    {currentUser.role}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => void handleSignOut()}
                  className="rounded-lg border border-slate-700 bg-canvas px-3 py-1.5 font-medium text-slate-200 transition hover:border-slate-500 hover:text-white focus:outline-none focus:ring-2 focus:ring-limeAccent"
                >
                  Sign out
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => openAuthModal('login')}
                  className="rounded-lg border border-slate-700 bg-canvas px-3 py-1.5 font-medium text-slate-200 transition hover:border-slate-500 hover:text-white focus:outline-none focus:ring-2 focus:ring-limeAccent"
                >
                  Sign in
                </button>
                <button
                  type="button"
                  onClick={() => openAuthModal('signup')}
                  className="rounded-lg bg-limeAccent px-3 py-1.5 font-bold text-canvas transition hover:brightness-105 focus:outline-none focus:ring-2 focus:ring-limeAccent"
                >
                  Join
                </button>
              </div>
            )}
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
                  Next Over Prediction
                </h2>
                <div className="mt-3 space-y-3">
                  <p className="text-lg font-semibold text-white">
                    {demoMatch.nextPrediction.open && demoMatch.nextPrediction.over !== null
                      ? `How many runs in over ${demoMatch.nextPrediction.over}?`
                      : 'Prediction window closed'}
                  </p>
                  <p className="text-xs text-slate-400">{demoMatch.nextPrediction.locksAt}</p>

                  {predictionEvaluation && predictionEvaluation.status === 'still_open' && (
                    <div
                      role="region"
                      aria-label="Confirm saved prediction"
                      className="rounded-xl border border-limeAccent/45 bg-limeAccent/10 p-3.5 text-xs"
                    >
                      <p className="font-semibold text-limeAccent">Confirm your saved prediction</p>
                      <p className="mt-1 text-slate-200">{predictionEvaluation.message}</p>
                      <div className="mt-3 flex gap-2">
                        <button
                          type="button"
                          disabled={predictionSubmitting}
                          onClick={() => void executePredictionSubmit(predictionEvaluation.draft)}
                          className="flex-1 rounded-lg bg-limeAccent px-3 py-2 font-bold text-canvas transition hover:brightness-105 focus:outline-none focus:ring-2 focus:ring-limeAccent disabled:opacity-60"
                        >
                          {predictionSubmitting ? 'Locking…' : 'Confirm prediction'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setPredictionEvaluation(null);
                            setPendingPredictionDraft(null);
                            clearPredictionDraft();
                          }}
                          className="rounded-lg border border-slate-600 bg-canvas px-3 py-2 text-slate-300 hover:text-white"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}

                  {predictionEvaluation && predictionEvaluation.status === 'closed' && (
                    <div
                      role="alert"
                      className="rounded-xl border border-wicketRed/50 bg-red-950/35 p-3.5 text-xs text-red-200"
                    >
                      <p className="font-semibold">Draft over closed</p>
                      <p className="mt-1">{predictionEvaluation.message}</p>
                      <button
                        type="button"
                        onClick={() => setPredictionEvaluation(null)}
                        className="mt-2 text-xs font-semibold text-limeAccent underline"
                      >
                        Dismiss
                      </button>
                    </div>
                  )}

                  <div className="grid grid-cols-3 gap-2">
                    {demoMatch.nextPrediction.buckets.map((bucket) => {
                      const active = selectedBucket === bucket;
                      return (
                        <button
                          key={bucket}
                          type="button"
                          aria-pressed={active}
                          disabled={!demoMatch.nextPrediction.open || predictionSubmitting}
                          onClick={() => {
                            setSelectedBucket(bucket);
                            setPredictionFeedback(null);
                          }}
                          className={`rounded-xl border px-3 py-2.5 text-center text-sm font-bold tabular-nums transition focus:outline-none focus:ring-2 focus:ring-limeAccent disabled:opacity-40 ${
                            active
                              ? 'border-limeAccent bg-limeAccent/15 text-limeAccent'
                              : 'border-slate-700 bg-canvas text-slate-200 hover:border-slate-500'
                          }`}
                        >
                          {bucket}
                        </button>
                      );
                    })}
                  </div>

                  <button
                    type="button"
                    disabled={
                      !demoMatch.nextPrediction.open || !selectedBucket || predictionSubmitting
                    }
                    onClick={() => void handlePredictionAction()}
                    className="w-full rounded-xl bg-limeAccent px-4 py-2.5 text-sm font-bold text-canvas transition hover:brightness-105 focus:outline-none focus:ring-2 focus:ring-limeAccent disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {currentUser ? 'Lock prediction' : 'Sign in to lock prediction'}
                  </button>

                  {lockedPrediction && (
                    <p className="rounded-lg border border-limeAccent/30 bg-canvas px-3 py-2 text-xs text-limeAccent">
                      Locked: {lockedPrediction.bucket} for Innings {lockedPrediction.innings}, Over{' '}
                      {lockedPrediction.over}
                    </p>
                  )}

                  {predictionFeedback && (
                    <p role="status" className="text-xs text-slate-300">
                      {predictionFeedback}
                    </p>
                  )}
                </div>
              </section>

              <section className="rounded-2xl border border-slate-800 bg-panel p-5">
                <div className="flex items-center justify-between">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                    Fan Chat
                  </h2>
                  <span className="text-[11px] text-slate-500">{chatMessages.length} msgs</span>
                </div>

                <div className="mt-3 max-h-48 space-y-2 overflow-y-auto rounded-xl border border-slate-800 bg-canvas p-3">
                  {chatMessages.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      No messages yet. Be the first fan to post once signed in.
                    </p>
                  ) : (
                    chatMessages.map((msg) => (
                      <div key={msg.id} className="text-xs">
                        <span className="font-semibold text-limeAccent">{msg.authorName}: </span>
                        <span className="text-slate-200">{msg.text}</span>
                      </div>
                    ))
                  )}
                </div>

                {chatConfirmPending && pendingChatDraft && currentUser && (
                  <div
                    role="region"
                    aria-label="Confirm saved chat message"
                    className="mt-3 rounded-xl border border-limeAccent/45 bg-limeAccent/10 p-3 text-xs"
                  >
                    <p className="font-semibold text-limeAccent">Signed in as {currentUser.name}</p>
                    <p className="mt-1 text-slate-200">
                      Confirm sending your saved message: &ldquo;{pendingChatDraft.text}&rdquo;?
                    </p>
                    <div className="mt-2.5 flex gap-2">
                      <button
                        type="button"
                        disabled={chatSubmitting}
                        onClick={() =>
                          void executeChatSend(pendingChatDraft.matchId, pendingChatDraft.text)
                        }
                        className="flex-1 rounded-lg bg-limeAccent px-3 py-1.5 font-bold text-canvas"
                      >
                        {chatSubmitting ? 'Sending…' : 'Confirm & send'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setChatConfirmPending(false);
                          setPendingChatDraft(null);
                          clearChatDraft();
                        }}
                        className="rounded-lg border border-slate-600 bg-canvas px-3 py-1.5 text-slate-300"
                      >
                        Dismiss
                      </button>
                    </div>
                  </div>
                )}

                <form onSubmit={(e) => void handleChatSubmit(e)} className="mt-3 flex gap-2">
                  <label htmlFor="fan-chat-input" className="sr-only">
                    Write a match chat message
                  </label>
                  <input
                    id="fan-chat-input"
                    type="text"
                    maxLength={280}
                    value={chatText}
                    onChange={(e) => {
                      setChatText(e.target.value);
                      if (chatConfirmPending) {
                        setChatConfirmPending(false);
                      }
                    }}
                    placeholder={
                      currentUser ? 'Cheer for your team…' : 'Type a message (sign in to send)…'
                    }
                    className="min-w-0 flex-1 rounded-xl border border-slate-700 bg-canvas px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-limeAccent focus:outline-none focus:ring-1 focus:ring-limeAccent"
                  />
                  <button
                    type="submit"
                    disabled={chatSubmitting || chatText.trim().length === 0}
                    className="rounded-xl bg-limeAccent px-3.5 py-2 text-xs font-bold text-canvas transition hover:brightness-105 disabled:opacity-50"
                  >
                    Send
                  </button>
                </form>

                {chatFeedback && (
                  <p role="alert" className="mt-2 text-xs text-red-300">
                    {chatFeedback}
                  </p>
                )}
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
                  </dl>
                ) : (
                  <p className="mt-3 text-xs text-slate-400">
                    Waiting for <code className="text-limeAccent">/ws</code> hello frame…
                  </p>
                )}
              </section>
            </aside>
          </div>
        )}
      </main>

      <AuthDialog
        open={authDialogOpen}
        initialMode={authDialogMode}
        contextNotice={authContextNotice}
        onClose={() => {
          setAuthDialogOpen(false);
          setAuthContextNotice(null);
        }}
        onAuthenticated={(auth) => void handleAuthenticated(auth)}
      />
    </div>
  );
}
