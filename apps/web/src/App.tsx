import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import {
  WsServerEventSchema,
  type AuthResponse,
  type MatchSummary,
  type PredictionBucket,
  type PredictionRecord,
  type SanitizedUser,
} from '@krikbuzz/shared';
import { AnalysisPanel } from './components/AnalysisPanel';
import { AskDrawer } from './components/AskDrawer';
import { AuthDialog, type AuthDialogMode } from './components/AuthDialog';
import { BroadcastHeader, type DesktopSection } from './components/BroadcastHeader';
import { LeaderboardPanel } from './components/LeaderboardPanel';
import { LiveFeedPanel } from './components/LiveFeedPanel';
import { MobileBottomNav, type MobileNavDestination } from './components/MobileBottomNav';
import { ChatPanel, PredictionPanel } from './components/PredictionAndChat';
import { ScoreboardHero, StickyMiniScore } from './components/ScoreboardHero';
import { ScorecardPanel } from './components/ScorecardPanel';
import { InningsHighlightsCard, WhatDidIMissCard } from './components/WhatDidIMissCard';
import {
  ApiClientError,
  buildMatchWsUrl,
  fetchBallsSince,
  fetchChatMessages,
  fetchHealth,
  fetchHighlights,
  fetchLeaderboard,
  fetchMatchById,
  fetchMatches,
  fetchMe,
  fetchMyPredictions,
  fetchScorecard,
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
import {
  advanceLiveCursor,
  createInitialScorecardSyncState,
  hasPendingFutureScorecard,
  receiveScorecardResponse,
  type ScorecardSyncState,
} from './lib/analysisSync';
import {
  HIGHLIGHTS_RETRY_DELAYS_MS,
  mergeSummaryEvents,
  needsPreviousInningsHighlightsReconcile,
  prunePriorEditionHighlights,
  selectPreviousInningsHighlights,
  type HighlightsStore,
} from './lib/highlightsSync';
import { loadOfflinePublicSnapshot, saveOfflinePublicSnapshot } from './lib/offlineStore';
import { buildLastLegalBallsRecap, buildMissedRecap, type MissedRecap } from './lib/recap';
import {
  applyBallToStream,
  applyChatEvent,
  applyCommentaryPatch,
  applyLeaderboardEvent,
  applyRepairedBallsToStream,
  applySummaryEvent,
  computeReconnectDelayMs,
  createInitialStreamStore,
  saveStoredMatchCursor,
  type BallFeedItem,
  type MatchStreamStore,
  type StreamConnectionState,
} from './lib/streamState';
import {
  filterBallsForTimeline,
  getAvailableTimelineInnings,
  selectTimelineOvers,
} from './lib/timeline';

const INITIAL_RECENT_BALL_WINDOW = 24;
const STALE_THRESHOLD_MS = 20_000;

type MatchSubTab = 'feed' | 'scorecard' | 'analysis';
const SUB_TABS: Array<{ id: MatchSubTab; label: string }> = [
  { id: 'feed', label: 'Live feed' },
  { id: 'scorecard', label: 'Scorecard' },
  { id: 'analysis', label: 'Analysis' },
];

export function App() {
  const [matches, setMatches] = useState<MatchSummary[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [reloadNonce, setReloadNonce] = useState(0);

  // Navigation & overlay state
  const [desktopSection, setDesktopSection] = useState<DesktopSection>('match');
  const [mobileSection, setMobileSection] = useState<MobileNavDestination>('match');
  const [activeTab, setActiveTab] = useState<MatchSubTab>('feed');
  const [askOpen, setAskOpen] = useState(false);

  // Sticky mini-score visibility (mobile/tablet)
  const heroRef = useRef<HTMLElement | null>(null);
  const [showStickyMiniScore, setShowStickyMiniScore] = useState(false);

  // Realtime stream state
  const [streamStore, setStreamStore] = useState<MatchStreamStore | null>(null);
  const [connectionState, setConnectionState] = useState<StreamConnectionState>(() =>
    typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'reconnecting',
  );
  const [reconnectAttempt, setReconnectAttempt] = useState(0);
  const [lastSyncedAt, setLastSyncedAt] = useState<number>(() => Date.now());
  const [offlineSavedAt, setOfflineSavedAt] = useState<string | null>(null);
  const [isStale, setIsStale] = useState(false);

  // Scorecard & Analysis data (cursor-gated so REST never overtakes the live WS scoreboard)
  const [scorecardSync, setScorecardSync] = useState<ScorecardSyncState>(() =>
    createInitialScorecardSyncState(),
  );
  const scorecard = scorecardSync.visible;
  const [scorecardLoading, setScorecardLoading] = useState(false);
  const [scorecardError, setScorecardError] = useState<string | null>(null);

  // Foreground wicket alert preference (Bell popover)
  const [wicketAlertsEnabled, setWicketAlertsEnabled] = useState(false);
  const [wicketToast, setWicketToast] = useState<string | null>(null);
  const wicketAlertsRef = useRef(wicketAlertsEnabled);
  wicketAlertsRef.current = wicketAlertsEnabled;

  // Signature feature: "What did I miss?" recap, innings-scoped over scrubber, & persisted highlights
  const [missedRecap, setMissedRecap] = useState<MissedRecap | null>(null);
  const [historicalOver, setHistoricalOver] = useState<number | null>(null);
  const [timelineInnings, setTimelineInnings] = useState<number | null>(null);
  const [archiveBalls, setArchiveBalls] = useState<BallFeedItem[]>([]);
  const [highlightedSeq, setHighlightedSeq] = useState<number | null>(null);
  const [highlightsStore, setHighlightsStore] = useState<HighlightsStore>({});
  const awayFromSeqRef = useRef<number | null>(null);
  const recapReqIdRef = useRef<number>(0);
  const scorecardReqIdRef = useRef<number>(0);

  const cursorRef = useRef<number>(0);
  const editionRef = useRef<number>(1);
  const hadConnectedOnceRef = useRef<boolean>(false);
  const gapRepairInFlightRef = useRef<boolean>(false);

  // Auth state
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
  const [myPredictions, setMyPredictions] = useState<PredictionRecord[]>([]);
  const [predictionFeedback, setPredictionFeedback] = useState<string | null>(null);
  const [predictionSubmitting, setPredictionSubmitting] = useState(false);

  // Chat state & guest draft preservation
  const [chatText, setChatText] = useState<string>(() => loadChatDraft()?.text ?? '');
  const [pendingChatDraft, setPendingChatDraft] = useState<ChatDraft | null>(() => loadChatDraft());
  const [chatConfirmPending, setChatConfirmPending] = useState(false);
  const [chatFeedback, setChatFeedback] = useState<string | null>(null);
  const [chatSubmitting, setChatSubmitting] = useState(false);

  // Initial public match load (opens directly on India vs Australia)
  useEffect(() => {
    const controller = new AbortController();

    async function load() {
      try {
        setLoading(true);
        setError(null);
        const [, matchesData] = await Promise.all([
          fetchHealth(controller.signal),
          fetchMatches(controller.signal),
        ]);

        const primary = matchesData.find((m) => m.id === 'demo') ?? matchesData[0];
        if (primary) {
          const recentSince = Math.max(0, primary.lastSeq - INITIAL_RECENT_BALL_WINDOW);
          const [recentBalls, initialChat, initialLb, initialSc, initialHighlights] =
            await Promise.all([
              primary.lastSeq > 0
                ? fetchBallsSince(primary.id, recentSince, controller.signal).catch(() => [])
                : Promise.resolve([]),
              fetchChatMessages(primary.id, controller.signal).catch(() => []),
              fetchLeaderboard(primary.id, controller.signal)
                .then((r) => r.entries)
                .catch(() => []),
              fetchScorecard(primary.id, primary.currentEdition, controller.signal).catch(
                () => null,
              ),
              fetchHighlights(primary.id, primary.currentEdition, controller.signal).catch(
                () => [],
              ),
            ]);

          if (controller.signal.aborted) {
            return;
          }

          if (initialSc) {
            setScorecardSync(
              createInitialScorecardSyncState(initialSc, {
                matchId: primary.id,
                edition: primary.currentEdition,
                lastSeq: primary.lastSeq,
              }),
            );
          }

          void saveOfflinePublicSnapshot({
            matchId: primary.id,
            match: primary,
            scorecard: initialSc,
            seq: primary.lastSeq,
            savedAt: new Date().toISOString(),
          });
          setOfflineSavedAt(null);

          cursorRef.current = primary.lastSeq;
          editionRef.current = primary.currentEdition;
          saveStoredMatchCursor(primary.id, primary.lastSeq);
          setStreamStore(
            createInitialStreamStore({
              match: primary,
              recentBalls,
              chatMessages: initialChat,
              leaderboard: initialLb,
            }),
          );
          setHighlightsStore(
            mergeSummaryEvents(
              {},
              initialHighlights.map((h) => ({
                type: 'summary' as const,
                matchId: h.matchId,
                edition: h.edition,
                innings: h.innings,
                language: h.language,
                items: h.items,
                source: h.source,
                asOfSeq: h.asOfSeq,
                serverTime: h.createdAt,
              })),
              { activeMatchId: primary.id, activeEdition: primary.currentEdition },
            ),
          );
        }

        if (!controller.signal.aborted) {
          setMatches(matchesData);
          setLastSyncedAt(Date.now());
          setIsStale(false);
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          const cached = await loadOfflinePublicSnapshot('demo');
          if (cached) {
            setMatches([cached.match]);
            if (cached.scorecard) {
              setScorecardSync(
                createInitialScorecardSyncState(cached.scorecard, {
                  matchId: cached.match.id,
                  edition: cached.match.currentEdition,
                  lastSeq: cached.seq,
                }),
              );
            }
            cursorRef.current = cached.seq;
            setStreamStore(
              createInitialStreamStore({
                match: cached.match,
                recentBalls: [],
                chatMessages: [],
                leaderboard: [],
              }),
            );
            setOfflineSavedAt(cached.savedAt);
            setConnectionState('offline');
          } else {
            setError(err instanceof Error ? err.message : 'Unable to reach Krikbuzz Live API');
          }
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    }

    void load();
    return () => controller.abort();
  }, [reloadNonce]);

  // Restore saved auth session if present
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

  const demoMatchBase = matches.find((m) => m.id === 'demo') ?? matches[0] ?? null;
  const demoMatchId = demoMatchBase?.id ?? null;

  const demoMatch: MatchSummary | null =
    demoMatchBase && streamStore && streamStore.matchId === demoMatchBase.id
      ? {
          ...demoMatchBase,
          lastSeq: streamStore.lastContiguousSeq,
          currentEdition: streamStore.snapshot.edition,
          currentInnings: streamStore.snapshot.innings,
          status: streamStore.snapshot.status,
          nextPrediction: streamStore.snapshot.nextPrediction,
          snapshot: streamStore.snapshot,
        }
      : demoMatchBase;

  const currentEdition = demoMatch?.currentEdition ?? 1;
  const currentSeq = demoMatch?.lastSeq ?? 0;
  editionRef.current = currentEdition;

  // Keep cursor-gated scorecard state synchronized whenever the applied live cursor advances,
  // and prune prior-edition highlights on edition rollover.
  useEffect(() => {
    if (!demoMatchId) {
      return;
    }
    setScorecardSync((prev) =>
      advanceLiveCursor(prev, {
        matchId: demoMatchId,
        edition: currentEdition,
        lastSeq: currentSeq,
      }),
    );
  }, [demoMatchId, currentEdition, currentSeq]);

  useEffect(() => {
    if (!demoMatchId) {
      return;
    }
    setHighlightsStore((prev) => prunePriorEditionHighlights(prev, demoMatchId, currentEdition));
  }, [demoMatchId, currentEdition]);

  // Observe main scoreboard hero to toggle sticky mobile mini-score on scroll
  useEffect(() => {
    const el = heroRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry) {
          setShowStickyMiniScore(!entry.isIntersecting);
        }
      },
      { threshold: 0.05, rootMargin: '-56px 0px 0px 0px' },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [demoMatchId]);

  // Monitor staleness honestly (marks stale if connected without fresh sync > STALE_THRESHOLD_MS)
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (connectionState === 'live' && Date.now() - lastSyncedAt > STALE_THRESHOLD_MS) {
        setIsStale(true);
      }
    }, 5000);
    return () => window.clearInterval(timer);
  }, [connectionState, lastSyncedAt]);

  // Refresh full scorecard whenever Scorecard/Analysis tab is active and seq advances;
  // gate responses against the applied live WS cursor so REST never shows a future ball.
  const loadScorecard = useCallback(async (matchId: string, edition: number) => {
    const reqId = ++scorecardReqIdRef.current;
    setScorecardLoading(true);
    setScorecardError(null);
    try {
      const data = await fetchScorecard(matchId, edition);
      if (reqId === scorecardReqIdRef.current) {
        setScorecardSync((prev) =>
          receiveScorecardResponse(prev, data, {
            matchId,
            edition: editionRef.current,
            lastSeq: cursorRef.current,
          }),
        );
      }
    } catch (err) {
      if (reqId === scorecardReqIdRef.current) {
        setScorecardError(err instanceof Error ? err.message : 'Unable to fetch scorecard');
      }
    } finally {
      if (reqId === scorecardReqIdRef.current) {
        setScorecardLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!demoMatchId) {
      return;
    }
    if (activeTab === 'scorecard' || activeTab === 'analysis') {
      void loadScorecard(demoMatchId, currentEdition);
    }
  }, [demoMatchId, currentEdition, currentSeq, activeTab, loadScorecard]);

  // If a buffered future scorecard stays ahead of the live WS cursor (missed WS ball),
  // reuse the existing replay path via /balls?since=<cursor> without stalling the scoreboard.
  const hasFutureBuffered =
    demoMatchId !== null &&
    hasPendingFutureScorecard(scorecardSync, {
      matchId: demoMatchId,
      edition: currentEdition,
      lastSeq: currentSeq,
    });

  useEffect(() => {
    if (!demoMatchId || !hasFutureBuffered || connectionState === 'offline') {
      return;
    }
    const timer = window.setTimeout(() => {
      if (gapRepairInFlightRef.current) {
        return;
      }
      gapRepairInFlightRef.current = true;
      void fetchBallsSince(demoMatchId, cursorRef.current)
        .then((repaired) => {
          if (repaired.length === 0) {
            return;
          }
          setStreamStore((prev) => {
            if (!prev || prev.matchId !== demoMatchId) {
              return prev;
            }
            const next = applyRepairedBallsToStream(prev, repaired);
            cursorRef.current = next.lastContiguousSeq;
            editionRef.current = next.snapshot.edition;
            saveStoredMatchCursor(demoMatchId, next.lastContiguousSeq);
            return next;
          });
        })
        .catch(() => undefined)
        .finally(() => {
          gapRepairInFlightRef.current = false;
        });
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [demoMatchId, hasFutureBuffered, connectionState]);

  // Reconcile missing previous-innings highlights on transition with bounded retry
  // (handles delayed summary worker or missed WS summary event without requiring page reload).
  const prevInningsParams = demoMatch
    ? {
        matchId: demoMatch.id,
        edition: demoMatch.currentEdition,
        currentInnings: demoMatch.currentInnings,
        matchStatus: demoMatch.status,
        hasFirstInningsSummary: demoMatch.snapshot.firstInningsSummary !== null,
      }
    : null;

  const previousInningsSummaries = prevInningsParams
    ? selectPreviousInningsHighlights(highlightsStore, prevInningsParams)
    : [];

  const needsHighlightsReconcile =
    prevInningsParams !== null &&
    needsPreviousInningsHighlightsReconcile(highlightsStore, prevInningsParams);

  useEffect(() => {
    if (!demoMatchId || !needsHighlightsReconcile || connectionState === 'offline') {
      return;
    }

    let cancelled = false;
    const timers: number[] = [];

    const pullHighlights = async () => {
      try {
        const items = await fetchHighlights(demoMatchId, currentEdition);
        if (cancelled || items.length === 0) {
          return false;
        }
        setHighlightsStore((prev) =>
          mergeSummaryEvents(
            prev,
            items.map((h) => ({
              type: 'summary' as const,
              matchId: h.matchId,
              edition: h.edition,
              innings: h.innings,
              language: h.language,
              items: h.items,
              source: h.source,
              asOfSeq: h.asOfSeq,
              serverTime: h.createdAt,
            })),
            { activeMatchId: demoMatchId, activeEdition: editionRef.current },
          ),
        );
        return true;
      } catch {
        return false;
      }
    };

    void (async () => {
      const foundImmediately = await pullHighlights();
      if (foundImmediately || cancelled) {
        return;
      }
      let cumulativeDelay = 0;
      for (const stepMs of HIGHLIGHTS_RETRY_DELAYS_MS) {
        cumulativeDelay += stepMs;
        const t = window.setTimeout(() => {
          if (!cancelled) {
            void pullHighlights();
          }
        }, cumulativeDelay);
        timers.push(t);
      }
    })();

    return () => {
      cancelled = true;
      for (const t of timers) {
        window.clearTimeout(t);
      }
    };
  }, [demoMatchId, currentEdition, needsHighlightsReconcile, connectionState]);

  const refreshMyPredictions = useCallback(async () => {
    if (!demoMatchId || !authToken) {
      setMyPredictions([]);
      return;
    }
    try {
      const items = await fetchMyPredictions(demoMatchId, authToken);
      setMyPredictions(items);
    } catch {
      // Non-fatal
    }
  }, [demoMatchId, authToken]);

  const refreshMyPredictionsRef = useRef(refreshMyPredictions);
  refreshMyPredictionsRef.current = refreshMyPredictions;

  useEffect(() => {
    void refreshMyPredictions();
  }, [refreshMyPredictions, currentEdition]);

  const refreshLeaderboard = useCallback(async () => {
    if (!demoMatchId) {
      return;
    }
    try {
      const lb = await fetchLeaderboard(demoMatchId);
      setStreamStore((prev) =>
        prev && prev.matchId === demoMatchId ? { ...prev, leaderboard: lb.entries } : prev,
      );
    } catch {
      // Non-fatal
    }
  }, [demoMatchId]);

  const restoreNonBallStateAfterReconnect = useCallback(async (matchId: string) => {
    const recentSince = Math.max(0, cursorRef.current - INITIAL_RECENT_BALL_WINDOW);
    const [restoredChat, restoredLb, recentBalls, restoredHighlights] = await Promise.all([
      fetchChatMessages(matchId).catch(() => null),
      fetchLeaderboard(matchId)
        .then((r) => r.entries)
        .catch(() => null),
      fetchBallsSince(matchId, recentSince).catch(() => null),
      fetchHighlights(matchId, editionRef.current).catch(() => null),
    ]);

    setStreamStore((prev) => {
      if (!prev || prev.matchId !== matchId) {
        return prev;
      }
      let next = prev;
      if (recentBalls) {
        next = applyRepairedBallsToStream(next, recentBalls);
        cursorRef.current = next.lastContiguousSeq;
        editionRef.current = next.snapshot.edition;
        saveStoredMatchCursor(matchId, next.lastContiguousSeq);
      }
      return {
        ...next,
        chatMessages: restoredChat ?? next.chatMessages,
        leaderboard: restoredLb ?? next.leaderboard,
      };
    });

    if (restoredHighlights && restoredHighlights.length > 0) {
      setHighlightsStore((prev) =>
        mergeSummaryEvents(
          prev,
          restoredHighlights.map((h) => ({
            type: 'summary' as const,
            matchId: h.matchId,
            edition: h.edition,
            innings: h.innings,
            language: h.language,
            items: h.items,
            source: h.source,
            asOfSeq: h.asOfSeq,
            serverTime: h.createdAt,
          })),
          { activeMatchId: matchId, activeEdition: editionRef.current },
        ),
      );
    }

    setLastSyncedAt(Date.now());
    setIsStale(false);

    // Build exact "What did I miss?" recap if user missed deliveries while away
    const awaySeq = awayFromSeqRef.current;
    if (awaySeq !== null && cursorRef.current > awaySeq) {
      awayFromSeqRef.current = null;
      const missedBalls = await fetchBallsSince(matchId, awaySeq).catch(() => []);
      const recap = buildMissedRecap(missedBalls, awaySeq, 'missed');
      if (recap) {
        setMissedRecap(recap);
      }
    }
  }, []);

  // Native WebSocket lifecycle with exponential backoff + jitter, gap repair & offline handling
  useEffect(() => {
    if (!demoMatchId) {
      return;
    }

    const matchId = demoMatchId;
    let disposed = false;
    let socket: WebSocket | null = null;
    let retryTimer: number | null = null;
    let pingTimer: number | null = null;
    let attempt = 0;

    const triggerGapRepair = async (fromSeq: number) => {
      if (gapRepairInFlightRef.current || disposed) {
        return;
      }
      gapRepairInFlightRef.current = true;
      setConnectionState('catching_up');
      try {
        const repaired = await fetchBallsSince(matchId, fromSeq);
        if (disposed) {
          return;
        }
        setStreamStore((prev) => {
          if (!prev || prev.matchId !== matchId) {
            return prev;
          }
          const next = applyRepairedBallsToStream(prev, repaired);
          cursorRef.current = next.lastContiguousSeq;
          saveStoredMatchCursor(matchId, next.lastContiguousSeq);
          return next;
        });
        setLastSyncedAt(Date.now());
        setIsStale(false);
        setConnectionState((prev) => (prev === 'offline' ? 'offline' : 'live'));
      } catch {
        // Reconnect cycle repairs via ?since=<lastContiguousSeq>
      } finally {
        gapRepairInFlightRef.current = false;
      }
    };

    const scheduleReconnect = () => {
      if (disposed) {
        return;
      }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setConnectionState('offline');
        return;
      }
      setConnectionState('reconnecting');
      const delayMs = computeReconnectDelayMs(attempt);
      attempt += 1;
      setReconnectAttempt(attempt);
      retryTimer = window.setTimeout(() => {
        connect();
      }, delayMs);
    };

    const connect = () => {
      if (disposed) {
        return;
      }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setConnectionState('offline');
        return;
      }

      const since = cursorRef.current;
      const ws = new WebSocket(buildMatchWsUrl(matchId, since));
      socket = ws;

      ws.addEventListener('open', () => {
        if (disposed) {
          ws.close();
          return;
        }
        const isReconnect = hadConnectedOnceRef.current;
        hadConnectedOnceRef.current = true;
        attempt = 0;
        setReconnectAttempt(0);
        setLastSyncedAt(Date.now());
        setIsStale(false);

        if (isReconnect) {
          setConnectionState('catching_up');
          void restoreNonBallStateAfterReconnect(matchId);
        } else {
          setConnectionState('live');
        }

        if (pingTimer !== null) {
          window.clearInterval(pingTimer);
        }
        pingTimer = window.setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'ping' }));
          }
        }, 12_000);
      });

      ws.addEventListener('message', (event) => {
        if (disposed) {
          return;
        }
        try {
          const parsed = WsServerEventSchema.safeParse(JSON.parse(String(event.data)));
          if (!parsed.success) {
            return;
          }
          const msg = parsed.data;
          setLastSyncedAt(Date.now());
          setIsStale(false);

          if (msg.type === 'hello') {
            if (msg.lastSeq > cursorRef.current) {
              setConnectionState('catching_up');
            } else {
              setConnectionState('live');
            }
            setStreamStore((prev) =>
              prev && prev.matchId === matchId
                ? { ...prev, targetCatchUpSeq: Math.max(prev.targetCatchUpSeq, msg.lastSeq) }
                : prev,
            );
            return;
          }

          if (msg.type === 'ball') {
            let detectedGapFrom: number | undefined;
            setStreamStore((prev) => {
              if (!prev || prev.matchId !== matchId) {
                return prev;
              }
              const outcome = applyBallToStream(prev, msg);
              if (outcome.status === 'gap_detected' && outcome.gapFromSeq !== undefined) {
                detectedGapFrom = outcome.gapFromSeq;
              }
              if (outcome.status === 'applied') {
                cursorRef.current = outcome.store.lastContiguousSeq;
                saveStoredMatchCursor(matchId, outcome.store.lastContiguousSeq);
                if (outcome.store.lastContiguousSeq >= outcome.store.targetCatchUpSeq) {
                  setConnectionState('live');
                }
                if (wicketAlertsRef.current && msg.outcome.isWicket) {
                  setWicketToast(
                    `WICKET! ${msg.commentaryText} (${msg.snapshot.battingTeamCode} ${msg.snapshot.score.runs}/${msg.snapshot.score.wickets})`,
                  );
                }
              } else if (
                outcome.status === 'duplicate' &&
                outcome.store.lastContiguousSeq >= outcome.store.targetCatchUpSeq
              ) {
                setConnectionState('live');
              }
              return outcome.store;
            });

            if (detectedGapFrom !== undefined) {
              void triggerGapRepair(detectedGapFrom);
            }
            return;
          }

          if (msg.type === 'commentary') {
            setStreamStore((prev) => (prev ? applyCommentaryPatch(prev, msg) : prev));
            return;
          }

          if (msg.type === 'chat') {
            setStreamStore((prev) => (prev ? applyChatEvent(prev, msg) : prev));
            return;
          }

          if (msg.type === 'leaderboard') {
            setStreamStore((prev) => (prev ? applyLeaderboardEvent(prev, msg) : prev));
            void refreshMyPredictionsRef.current();
            return;
          }

          if (msg.type === 'summary') {
            setStreamStore((prev) => (prev ? applySummaryEvent(prev, msg) : prev));
            setHighlightsStore((prev) =>
              mergeSummaryEvents(prev, [msg], {
                activeMatchId: matchId,
                activeEdition: editionRef.current,
              }),
            );
          }
        } catch {
          // Ignore unparseable frames safely
        }
      });

      ws.addEventListener('close', () => {
        if (pingTimer !== null) {
          window.clearInterval(pingTimer);
          pingTimer = null;
        }
        if (!disposed) {
          scheduleReconnect();
        }
      });

      ws.addEventListener('error', () => {
        if (!disposed && ws.readyState === WebSocket.OPEN) {
          ws.close();
        }
      });
    };

    const handleOffline = () => {
      if (awayFromSeqRef.current === null && cursorRef.current > 0) {
        awayFromSeqRef.current = cursorRef.current;
      }
      if (retryTimer !== null) {
        window.clearTimeout(retryTimer);
        retryTimer = null;
      }
      setConnectionState('offline');
      socket?.close();
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        if (awayFromSeqRef.current === null && cursorRef.current > 0) {
          awayFromSeqRef.current = cursorRef.current;
        }
      } else if (
        document.visibilityState === 'visible' &&
        awayFromSeqRef.current !== null &&
        cursorRef.current > awayFromSeqRef.current
      ) {
        const fromSeq = awayFromSeqRef.current;
        awayFromSeqRef.current = null;
        void fetchBallsSince(matchId, fromSeq)
          .then((missed) => {
            const recap = buildMissedRecap(missed, fromSeq, 'missed');
            if (recap) {
              setMissedRecap(recap);
            }
          })
          .catch(() => undefined);
      }
    };

    const handleOnline = () => {
      if (disposed) {
        return;
      }
      attempt = 0;
      setReconnectAttempt(0);
      setConnectionState('reconnecting');
      connect();
    };

    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);
    document.addEventListener('visibilitychange', handleVisibility);
    connect();

    return () => {
      disposed = true;
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
      document.removeEventListener('visibilitychange', handleVisibility);
      if (retryTimer !== null) {
        window.clearTimeout(retryTimer);
      }
      if (pingTimer !== null) {
        window.clearInterval(pingTimer);
      }
      socket?.close();
    };
  }, [demoMatchId, restoreNonBallStateAfterReconnect]);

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
      setMyPredictions((prev) => [record, ...prev.filter((p) => p.id !== record.id)]);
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
      setStreamStore((prev) =>
        prev
          ? applyChatEvent(prev, {
              type: 'chat',
              matchId,
              message: created,
              serverTime: created.createdAt,
            })
          : prev,
      );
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

  function handleSubTabKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      setActiveTab(SUB_TABS[(index + 1) % SUB_TABS.length]!.id);
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      setActiveTab(SUB_TABS[(index - 1 + SUB_TABS.length) % SUB_TABS.length]!.id);
    }
  }

  function handleMobileNavSelect(dest: MobileNavDestination) {
    if (dest === 'ask') {
      setAskOpen(true);
      return;
    }
    setMobileSection(dest);
    if (dest === 'standings') {
      setDesktopSection('leaderboard');
      void refreshLeaderboard();
    } else {
      setDesktopSection('match');
    }
  }

  const isOffline = connectionState === 'offline';
  const chatMessages = streamStore?.chatMessages ?? [];
  const ballFeed = streamStore?.balls ?? [];
  const leaderboardEntries = streamStore?.leaderboard ?? [];

  return (
    <div className="min-h-screen bg-canvas text-ink-primary">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-accent focus:px-3 focus:py-2 focus:text-xs focus:font-bold focus:text-accent-ink"
      >
        Skip to match centre
      </a>

      <BroadcastHeader
        activeSection={desktopSection}
        onSelectSection={(sec) => {
          setDesktopSection(sec);
          setMobileSection(sec === 'leaderboard' ? 'standings' : 'match');
          if (sec === 'leaderboard') {
            void refreshLeaderboard();
          }
        }}
        onOpenAsk={() => setAskOpen(true)}
        connectionState={connectionState}
        isStale={isStale}
        reconnectAttempt={reconnectAttempt}
        wicketAlertsEnabled={wicketAlertsEnabled}
        onToggleWicketAlerts={() => {
          setWicketAlertsEnabled((prev) => !prev);
          setWicketToast(null);
        }}
        currentUser={currentUser}
        onOpenAuth={(mode) => openAuthModal(mode)}
        onSignOut={() => void handleSignOut()}
      />

      {demoMatch && (
        <StickyMiniScore
          match={demoMatch}
          visible={showStickyMiniScore && mobileSection === 'match'}
          onJumpTop={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
          onOpenPredict={() => setMobileSection('predict')}
        />
      )}

      <main
        id="main-content"
        className="mx-auto max-w-[1280px] px-3 pb-24 pt-4 sm:px-5 lg:pb-8 lg:pt-5"
      >
        {/* Operational banners: Offline, Stale, Wicket toast */}
        {isOffline && (
          <div
            role="status"
            className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-wicket/50 bg-wicket-soft px-4 py-2.5 text-xs text-wicket-ink"
          >
            <span>
              You are offline — showing last synced score at seq #{currentSeq}
              {offlineSavedAt
                ? ` (Last updated ${new Date(offlineSavedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })})`
                : ''}
              . Stream resumes automatically when back online.
            </span>
          </div>
        )}

        {!isOffline && isStale && (
          <div
            role="status"
            className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-warning/50 bg-warning-soft px-4 py-2.5 text-xs text-warning-ink"
          >
            <span>Feed has not received a fresh heartbeat recently (last seq #{currentSeq}).</span>
            <button
              type="button"
              onClick={() => setReloadNonce((n) => n + 1)}
              className="min-h-[36px] rounded-lg bg-warning px-3 py-1 text-xs font-bold text-white dark:text-[#090D11]"
            >
              Refresh now
            </button>
          </div>
        )}

        {wicketToast && (
          <div
            role="alert"
            className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-wicket bg-wicket-soft px-4 py-2.5 text-xs font-semibold text-wicket-ink"
          >
            <span>{wicketToast}</span>
            <button
              type="button"
              onClick={() => setWicketToast(null)}
              className="min-h-[36px] shrink-0 rounded border border-wicket/50 px-2.5 py-1 text-[11px] hover:bg-wicket/15"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Loading skeleton preserving exact 2:1 geometry to avoid layout shifts */}
        {loading && !demoMatch && (
          <div
            aria-busy="true"
            aria-label="Loading match centre"
            className="grid gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]"
          >
            <div className="space-y-5">
              <div className="h-[310px] animate-pulse rounded-2xl border border-edge bg-surface" />
              <div className="h-[360px] animate-pulse rounded-2xl border border-edge bg-surface" />
            </div>
            <div className="space-y-5">
              <div className="h-[240px] animate-pulse rounded-2xl border border-edge bg-surface" />
              <div className="h-[340px] animate-pulse rounded-2xl border border-edge bg-surface" />
            </div>
          </div>
        )}

        {/* Error & Retry state */}
        {error && !demoMatch && (
          <div
            role="alert"
            className="rounded-2xl border border-wicket/50 bg-wicket-soft p-6 text-sm text-wicket-ink"
          >
            <p className="font-bold">Could not load live match data</p>
            <p className="mt-1 text-xs opacity-90">{error}</p>
            <button
              type="button"
              onClick={() => setReloadNonce((n) => n + 1)}
              className="mt-4 min-h-[44px] rounded-xl bg-accent px-4 py-2 text-xs font-extrabold text-accent-ink transition hover:bg-accent-hover"
            >
              Retry connection
            </button>
          </div>
        )}

        {/* Genuine Empty State */}
        {!loading && !error && !demoMatch && (
          <div className="rounded-2xl border border-edge bg-surface p-6 text-sm text-ink-secondary shadow-card">
            No matches seeded yet. Run{' '}
            <code className="font-semibold text-accent">npm run db:seed</code> to seed the demo
            simulation.
          </div>
        )}

        {/* Primary Broadcast Grid: max-w-[1280px], 2:1 split, 20px (gap-5) */}
        {demoMatch && (
          <div className="grid gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            {/* LEFT COLUMN (2fr on desktop) */}
            <div className="min-w-0 space-y-5">
              {/* Always show Hero Scoreboard on desktop, and on mobile when on 'match' */}
              <div className={mobileSection === 'match' ? 'block' : 'hidden lg:block'}>
                <ScoreboardHero
                  match={demoMatch}
                  heroRef={heroRef}
                  latestBallText={ballFeed[0]?.commentaryText ?? null}
                  onQuickPredictMobile={() => setMobileSection('predict')}
                />
              </div>

              {/* Signature "What did I miss?" dismissible recap card */}
              {missedRecap && (
                <WhatDidIMissCard
                  recap={missedRecap}
                  onDismiss={() => setMissedRecap(null)}
                  onSelectSeq={(seq) => {
                    setDesktopSection('match');
                    setMobileSection('match');
                    setActiveTab('feed');
                    setHistoricalOver(null);
                    setHighlightedSeq(seq);
                  }}
                />
              )}

              {/* Grounded 3-item Previous-Innings Highlights (collapsed disclosure by default) */}
              {previousInningsSummaries.length > 0 && (
                <InningsHighlightsCard
                  summaries={previousInningsSummaries}
                  firstInningsSummary={demoMatch.snapshot.firstInningsSummary}
                  teamNames={{
                    [demoMatch.teams.home.code]: demoMatch.teams.home.name,
                    [demoMatch.teams.away.code]: demoMatch.teams.away.name,
                  }}
                />
              )}

              {/* Desktop Leaderboard focus OR Match sub-tabs */}
              {desktopSection === 'leaderboard' ? (
                <div className={mobileSection === 'standings' ? 'block' : 'hidden lg:block'}>
                  <LeaderboardPanel
                    entries={leaderboardEntries}
                    edition={demoMatch.currentEdition}
                    currentUser={currentUser}
                    onRefresh={() => void refreshLeaderboard()}
                  />
                </div>
              ) : (
                <section
                  aria-label="Match details"
                  className={`rounded-2xl border border-edge bg-surface p-4 shadow-card sm:p-5 ${
                    mobileSection === 'match' ? 'block' : 'hidden lg:block'
                  }`}
                >
                  <div
                    role="tablist"
                    aria-label="Match views"
                    className="mb-4 flex gap-1.5 border-b border-edge pb-3"
                  >
                    {SUB_TABS.map((tab, idx) => {
                      const selected = activeTab === tab.id;
                      return (
                        <button
                          key={tab.id}
                          id={`tab-${tab.id}`}
                          type="button"
                          role="tab"
                          aria-selected={selected}
                          aria-controls={`panel-${tab.id}`}
                          onClick={() => setActiveTab(tab.id)}
                          onKeyDown={(e) => handleSubTabKeyDown(e, idx)}
                          className={`min-h-[44px] rounded-xl px-3.5 py-2 text-xs font-bold transition active:scale-[0.98] sm:text-sm ${
                            selected
                              ? 'bg-accent text-accent-ink'
                              : 'border border-edge bg-surface-muted/70 text-ink-secondary hover:border-edge-strong hover:text-ink-primary'
                          }`}
                        >
                          {tab.label}
                        </button>
                      );
                    })}
                  </div>

                  <div
                    id={`panel-${activeTab}`}
                    role="tabpanel"
                    aria-labelledby={`tab-${activeTab}`}
                  >
                    {activeTab === 'feed' && (
                      <div className="space-y-3">
                        {/* Innings-scoped scrubbable over timeline + deterministic "Last 12 legal balls" snapshot */}
                        {(() => {
                          const activeTimelineInnings = timelineInnings ?? demoMatch.currentInnings;
                          const isViewingPreviousInnings =
                            activeTimelineInnings !== demoMatch.currentInnings;
                          const combinedBalls =
                            archiveBalls.length > 0
                              ? [
                                  ...ballFeed,
                                  ...archiveBalls.filter(
                                    (ab) => !ballFeed.some((bf) => bf.seq === ab.seq),
                                  ),
                                ].sort((a, b) => b.seq - a.seq)
                              : ballFeed;
                          const availableInnings =
                            demoMatch.currentInnings === 2
                              ? [1, 2]
                              : getAvailableTimelineInnings(
                                  combinedBalls,
                                  demoMatch.currentEdition,
                                  demoMatch.currentInnings,
                                );
                          const overShortcuts = selectTimelineOvers(combinedBalls, {
                            edition: demoMatch.currentEdition,
                            innings: activeTimelineInnings,
                            maxShortcuts: 6,
                          });
                          const visibleBalls = filterBallsForTimeline(combinedBalls, {
                            edition: demoMatch.currentEdition,
                            innings: activeTimelineInnings,
                            selectedOver: historicalOver,
                            isViewingPreviousInnings,
                          });

                          const handleSwitchTimelineInnings = (inn: number) => {
                            if (inn === demoMatch.currentInnings) {
                              setTimelineInnings(null);
                              setHistoricalOver(null);
                              return;
                            }
                            setTimelineInnings(inn);
                            setHistoricalOver(null);
                            // Load earlier innings deliveries for this edition if not already in memory
                            const hasInnBalls = combinedBalls.some(
                              (b) => b.edition === demoMatch.currentEdition && b.innings === inn,
                            );
                            if (!hasInnBalls && demoMatch.lastSeq > 0) {
                              void fetchBallsSince(demoMatch.id, 0, undefined, demoMatch.lastSeq)
                                .then((all) => {
                                  const mapped: BallFeedItem[] = all
                                    .filter((d) => d.edition === demoMatch.currentEdition)
                                    .map((d) => ({
                                      seq: d.seq,
                                      edition: d.edition,
                                      innings: d.innings,
                                      over: d.over,
                                      ballInOver: d.ballInOver,
                                      legalBall: d.legalBall,
                                      runsTotal: d.outcome.runsTotal,
                                      outcomeCode: d.outcome.outcomeCode,
                                      isWicket: d.outcome.isWicket,
                                      isBoundary: d.outcome.isBoundary,
                                      commentaryText: d.commentaryText,
                                      commentarySource: d.commentarySource,
                                      serverTime: d.createdAt,
                                    }));
                                  setArchiveBalls(mapped);
                                })
                                .catch(() => undefined);
                            }
                          };

                          return (
                            <>
                              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-edge bg-surface-muted/65 p-2.5 text-xs">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="text-xs font-semibold uppercase tracking-wider text-ink-secondary">
                                    Timeline:
                                  </span>

                                  {availableInnings.length > 1 && (
                                    <div
                                      role="group"
                                      aria-label="Timeline innings switch"
                                      className="flex items-center gap-1 rounded-xl border border-edge bg-surface p-1"
                                    >
                                      {availableInnings.map((inn) => (
                                        <button
                                          key={inn}
                                          type="button"
                                          onClick={() => handleSwitchTimelineInnings(inn)}
                                          className={`min-h-[36px] rounded-lg px-2.5 py-1 text-xs font-bold transition ${
                                            activeTimelineInnings === inn
                                              ? 'bg-accent text-accent-ink'
                                              : 'text-ink-secondary hover:text-ink-primary'
                                          }`}
                                        >
                                          Inn {inn}
                                        </button>
                                      ))}
                                    </div>
                                  )}

                                  <button
                                    type="button"
                                    onClick={() => {
                                      setTimelineInnings(null);
                                      setHistoricalOver(null);
                                    }}
                                    className={`min-h-[44px] rounded-xl px-3 py-2 text-xs font-bold transition active:scale-[0.98] ${
                                      historicalOver === null && !isViewingPreviousInnings
                                        ? 'bg-accent text-accent-ink'
                                        : 'border border-edge bg-surface text-ink-secondary hover:border-edge-strong hover:text-ink-primary'
                                    }`}
                                  >
                                    Live
                                  </button>

                                  {overShortcuts.map((ov) => (
                                    <button
                                      key={`${activeTimelineInnings}-${ov}`}
                                      type="button"
                                      onClick={() => setHistoricalOver(ov)}
                                      className={`min-h-[44px] rounded-xl px-3 py-2 text-xs font-semibold tabular-nums transition active:scale-[0.98] ${
                                        historicalOver === ov
                                          ? 'border border-accent bg-accent/12 text-accent'
                                          : 'border border-edge bg-surface text-ink-secondary hover:border-edge-strong hover:text-ink-primary'
                                      }`}
                                    >
                                      Over {ov}
                                    </button>
                                  ))}
                                </div>

                                <button
                                  type="button"
                                  onClick={() => {
                                    // Freeze match, edition, innings, ending over, and endSeq at click time
                                    const frozenEdition = demoMatch.currentEdition;
                                    const frozenInnings = demoMatch.currentInnings;
                                    const frozenEndSeq = demoMatch.lastSeq;
                                    const frozenOvers = demoMatch.snapshot.score.oversDisplay;
                                    const reqId = ++recapReqIdRef.current;
                                    const lookbackSince = Math.max(0, frozenEndSeq - 40);

                                    void fetchBallsSince(
                                      demoMatch.id,
                                      lookbackSince,
                                      undefined,
                                      frozenEndSeq,
                                    )
                                      .then((bounded) => {
                                        if (reqId !== recapReqIdRef.current) {
                                          return;
                                        }
                                        const recap = buildLastLegalBallsRecap(bounded, {
                                          edition: frozenEdition,
                                          innings: frozenInnings,
                                          endSeq: frozenEndSeq,
                                          maxLegalBalls: 12,
                                          endingOversDisplay: frozenOvers,
                                        });
                                        if (recap) {
                                          setMissedRecap(recap);
                                        }
                                      })
                                      .catch(() => undefined);
                                  }}
                                  disabled={demoMatch.lastSeq === 0}
                                  className="min-h-[44px] rounded-xl border border-accent/45 bg-accent/10 px-3 py-2 text-xs font-bold text-accent transition hover:bg-accent/18 active:scale-[0.98] disabled:opacity-40"
                                >
                                  Last 12 legal balls
                                </button>
                              </div>

                              {(historicalOver !== null || isViewingPreviousInnings) && (
                                <div className="flex items-center justify-between gap-2 rounded-xl border border-warning/50 bg-warning-soft px-3 py-2 text-xs text-warning-ink">
                                  <span>
                                    Historical view: Innings {activeTimelineInnings}
                                    {historicalOver !== null
                                      ? ` · Over ${historicalOver}`
                                      : ''}{' '}
                                    (live play continues in Innings {demoMatch.currentInnings} at{' '}
                                    {demoMatch.snapshot.score.oversDisplay} ov)
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setHistoricalOver(null);
                                      setTimelineInnings(null);
                                    }}
                                    className="min-h-[44px] shrink-0 rounded-xl bg-accent px-3 py-2 text-xs font-extrabold text-accent-ink transition hover:bg-accent-hover"
                                  >
                                    Back to live
                                  </button>
                                </div>
                              )}

                              <LiveFeedPanel
                                balls={visibleBalls}
                                lastContiguousSeq={
                                  streamStore?.lastContiguousSeq ?? demoMatch.lastSeq
                                }
                                oversDisplay={demoMatch.snapshot.score.oversDisplay}
                                highlightedSeq={highlightedSeq}
                                onClearHighlight={() => {
                                  setHighlightedSeq(null);
                                  setHistoricalOver(null);
                                  setTimelineInnings(null);
                                }}
                              />
                            </>
                          );
                        })()}
                      </div>
                    )}
                    {activeTab === 'scorecard' && (
                      <ScorecardPanel
                        scorecard={scorecard}
                        loading={scorecardLoading}
                        error={scorecardError}
                        onRetry={() => void loadScorecard(demoMatch.id, demoMatch.currentEdition)}
                        teams={demoMatch.teams}
                      />
                    )}
                    {activeTab === 'analysis' && (
                      <AnalysisPanel
                        match={demoMatch}
                        scorecard={scorecard}
                        loading={scorecardLoading}
                        error={scorecardError}
                        onRetry={() => void loadScorecard(demoMatch.id, demoMatch.currentEdition)}
                      />
                    )}
                  </div>
                </section>
              )}

              {/* Mobile Standings view when selected from bottom nav */}
              {mobileSection === 'standings' && desktopSection !== 'leaderboard' && (
                <div className="lg:hidden">
                  <LeaderboardPanel
                    entries={leaderboardEntries}
                    edition={demoMatch.currentEdition}
                    currentUser={currentUser}
                    onRefresh={() => void refreshLeaderboard()}
                  />
                </div>
              )}
            </div>

            {/* RIGHT COLUMN (1fr on desktop): Prediction panel above Live Fan Chat */}
            <aside className="min-w-0 space-y-5">
              <div className={mobileSection === 'predict' ? 'block' : 'hidden lg:block'}>
                <PredictionPanel
                  match={demoMatch}
                  currentUser={currentUser}
                  selectedBucket={selectedBucket}
                  onSelectBucket={(bucket) => {
                    setSelectedBucket(bucket);
                    setPredictionFeedback(null);
                  }}
                  predictionEvaluation={predictionEvaluation}
                  onConfirmDraft={(draft) => void executePredictionSubmit(draft)}
                  onDismissDraft={() => {
                    setPredictionEvaluation(null);
                    setPendingPredictionDraft(null);
                    clearPredictionDraft();
                  }}
                  onSubmitAction={() => void handlePredictionAction()}
                  lockedPrediction={lockedPrediction}
                  myPredictions={myPredictions}
                  leaderboardEntries={leaderboardEntries}
                  feedback={predictionFeedback}
                  submitting={predictionSubmitting}
                  isOffline={isOffline}
                />
              </div>

              <div className={mobileSection === 'chat' ? 'block' : 'hidden lg:block'}>
                <ChatPanel
                  messages={chatMessages}
                  currentUser={currentUser}
                  chatText={chatText}
                  onChatTextChange={(text) => {
                    setChatText(text);
                    if (chatConfirmPending) {
                      setChatConfirmPending(false);
                    }
                  }}
                  onSubmitChat={(e) => void handleChatSubmit(e)}
                  pendingChatDraft={pendingChatDraft}
                  chatConfirmPending={chatConfirmPending}
                  onConfirmChatDraft={(draft) => void executeChatSend(draft.matchId, draft.text)}
                  onDismissChatDraft={() => {
                    setChatConfirmPending(false);
                    setPendingChatDraft(null);
                    clearChatDraft();
                  }}
                  feedback={chatFeedback}
                  submitting={chatSubmitting}
                  isOffline={isOffline}
                />
              </div>
            </aside>
          </div>
        )}
      </main>

      {demoMatch && (
        <MobileBottomNav
          active={askOpen ? 'ask' : mobileSection}
          onSelect={handleMobileNavSelect}
          predictionOver={demoMatch.nextPrediction.open ? demoMatch.nextPrediction.over : null}
          chatCount={chatMessages.length}
        />
      )}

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

      {demoMatch && (
        <AskDrawer
          open={askOpen}
          matchId={demoMatch.id}
          matchTitle={demoMatch.title}
          battingTeamName={
            demoMatch.snapshot.battingTeamCode === demoMatch.teams.home.code
              ? demoMatch.teams.home.name
              : demoMatch.teams.away.name
          }
          isChase={demoMatch.snapshot.target !== null}
          authToken={authToken}
          isOffline={isOffline}
          onClose={() => setAskOpen(false)}
          onSelectEvidence={(ev) => {
            setDesktopSection('match');
            setMobileSection('match');
            if (ev.kind === 'scorecard') {
              setActiveTab('scorecard');
            } else if (ev.kind === 'ball') {
              setActiveTab('feed');
              setHistoricalOver(null);
              if (ev.seq !== undefined) {
                setHighlightedSeq(ev.seq);
              }
            }
          }}
        />
      )}
    </div>
  );
}
