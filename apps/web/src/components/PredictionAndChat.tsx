import { useEffect, useRef, useState, type FormEvent } from 'react';
import type {
  ChatMessage,
  LeaderboardEntry,
  MatchSummary,
  PredictionBucket,
  PredictionRecord,
  SanitizedUser,
} from '@krikbuzz/shared';
import type { ChatDraft, PredictionDraft, PredictionDraftEvaluation } from '../lib/drafts';

export interface PredictionPanelProps {
  match: MatchSummary;
  currentUser: SanitizedUser | null;
  selectedBucket: PredictionBucket | null;
  onSelectBucket: (bucket: PredictionBucket) => void;
  predictionEvaluation: PredictionDraftEvaluation | null;
  onConfirmDraft: (draft: PredictionDraft) => void;
  onDismissDraft: () => void;
  onSubmitAction: () => void;
  lockedPrediction: PredictionRecord | null;
  myPredictions: PredictionRecord[];
  leaderboardEntries: LeaderboardEntry[];
  feedback: string | null;
  submitting: boolean;
  isOffline: boolean;
}

export function PredictionPanel({
  match,
  currentUser,
  selectedBucket,
  onSelectBucket,
  predictionEvaluation,
  onConfirmDraft,
  onDismissDraft,
  onSubmitAction,
  lockedPrediction,
  myPredictions,
  leaderboardEntries,
  feedback,
  submitting,
  isOffline,
}: PredictionPanelProps) {
  const [showScoringInfo, setShowScoringInfo] = useState(false);
  const next = match.nextPrediction;

  const activeLocked =
    lockedPrediction &&
    lockedPrediction.edition === next.edition &&
    lockedPrediction.innings === next.innings &&
    lockedPrediction.over === next.over
      ? lockedPrediction
      : (myPredictions.find(
          (p) => p.edition === next.edition && p.innings === next.innings && p.over === next.over,
        ) ?? null);

  const lastSettled = myPredictions.find((p) => p.status === 'settled' || p.status === 'void');
  const topStandings = leaderboardEntries.slice(0, 3);

  return (
    <section
      aria-label="Next over prediction"
      className="rounded-2xl border border-edge bg-surface p-5 shadow-card"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h2 className="text-xs font-bold uppercase tracking-wider text-accent">
            Predict &amp; Compete
          </h2>
          <button
            type="button"
            onClick={() => setShowScoringInfo((prev) => !prev)}
            aria-expanded={showScoringInfo}
            className="rounded-md border border-edge bg-surface-muted px-2 py-0.5 text-[11px] font-semibold text-ink-secondary transition hover:border-edge-strong hover:text-ink-primary"
          >
            {showScoringInfo ? 'Hide rules' : 'Scoring?'}
          </button>
        </div>
        <span className="rounded bg-surface-muted px-2 py-0.5 text-[11px] font-medium tabular-nums text-ink-secondary">
          Ed #{next.edition} · Inn {next.innings}
        </span>
      </div>

      {showScoringInfo && (
        <div className="mt-2.5 rounded-xl border border-edge bg-surface-muted p-3 text-[11px] leading-relaxed text-ink-secondary">
          <p className="font-semibold text-ink-primary">One-over prediction scoring</p>
          <p className="mt-1">
            Buckets: <strong className="text-ink-primary">0–5</strong>,{' '}
            <strong className="text-ink-primary">6–10</strong>,{' '}
            <strong className="text-ink-primary">11+</strong> total runs (including extras).
            <strong className="text-accent"> +10 pts</strong> exact ·{' '}
            <strong className="text-info-ink">+3 pts</strong> adjacent bucket ·{' '}
            <strong>0 pts</strong> otherwise. Incomplete final overs are voided.
          </p>
        </div>
      )}

      <p className="mt-2.5 font-display text-2xl font-bold tracking-wide text-ink-primary">
        {next.open && next.over !== null
          ? `How many runs in over ${next.over}?`
          : 'Prediction window closed'}
      </p>
      <p className="mt-1 text-xs text-ink-secondary">{next.locksAt}</p>

      {predictionEvaluation && predictionEvaluation.status === 'still_open' && (
        <div
          role="region"
          aria-label="Confirm saved prediction"
          className="mt-3.5 rounded-xl border border-accent/45 bg-accent/10 p-3.5 text-xs"
        >
          <p className="font-semibold text-accent">Confirm your saved prediction</p>
          <p className="mt-1 text-ink-primary">{predictionEvaluation.message}</p>
          <div className="mt-3 flex gap-2">
            <button
              type="button"
              disabled={submitting || isOffline}
              onClick={() => onConfirmDraft(predictionEvaluation.draft)}
              className="min-h-[44px] flex-1 rounded-lg bg-accent px-3 py-2 font-bold text-accent-ink transition hover:bg-accent-hover active:scale-[0.98] disabled:opacity-60"
            >
              {submitting ? 'Locking…' : 'Confirm prediction'}
            </button>
            <button
              type="button"
              onClick={onDismissDraft}
              className="min-h-[44px] rounded-lg border border-edge-strong bg-surface px-3 py-2 text-ink-secondary transition hover:bg-surface-muted hover:text-ink-primary"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {predictionEvaluation && predictionEvaluation.status === 'closed' && (
        <div
          role="alert"
          className="mt-3.5 rounded-xl border border-wicket/50 bg-wicket-soft p-3.5 text-xs text-wicket-ink"
        >
          <p className="font-semibold">Draft over closed</p>
          <p className="mt-1">{predictionEvaluation.message}</p>
          <button
            type="button"
            onClick={onDismissDraft}
            className="mt-2 text-xs font-semibold text-accent underline"
          >
            Dismiss
          </button>
        </div>
      )}

      <div
        role="radiogroup"
        aria-label={
          next.open && next.over !== null
            ? `Predicted runs in over ${next.over}`
            : 'Prediction runs buckets'
        }
        className="mt-4 grid grid-cols-3 gap-2"
      >
        {next.buckets.map((bucket, idx) => {
          const active = selectedBucket === bucket;
          return (
            <button
              key={bucket}
              type="button"
              role="radio"
              aria-checked={active}
              disabled={!next.open || submitting || isOffline}
              onClick={() => onSelectBucket(bucket)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
                  e.preventDefault();
                  onSelectBucket(next.buckets[(idx + 1) % next.buckets.length]!);
                } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
                  e.preventDefault();
                  onSelectBucket(
                    next.buckets[(idx - 1 + next.buckets.length) % next.buckets.length]!,
                  );
                }
              }}
              className={`min-h-[48px] rounded-xl border px-2 py-2.5 text-center font-display text-lg font-extrabold tracking-wide tabular-nums transition active:scale-[0.98] focus:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-40 ${
                active
                  ? 'border-accent bg-accent/12 text-accent shadow-card'
                  : 'border-edge bg-surface-muted/70 text-ink-primary hover:border-edge-strong hover:bg-surface-hover'
              }`}
            >
              {bucket}
            </button>
          );
        })}
      </div>

      <button
        type="button"
        disabled={!next.open || !selectedBucket || submitting || isOffline}
        onClick={onSubmitAction}
        className="mt-3.5 min-h-[44px] w-full rounded-xl bg-accent px-4 py-2.5 text-sm font-extrabold text-accent-ink transition hover:bg-accent-hover active:scale-[0.99] disabled:cursor-not-allowed disabled:bg-surface-muted disabled:text-ink-muted"
      >
        {isOffline
          ? 'Offline — predictions paused'
          : currentUser
            ? 'Lock prediction'
            : 'Sign in to lock prediction'}
      </button>

      {activeLocked && (
        <div className="mt-3 rounded-xl border border-accent/40 bg-accent/10 px-3 py-2 text-xs text-accent">
          Locked <strong>{activeLocked.bucket}</strong> for Inn {activeLocked.innings}, Over{' '}
          {activeLocked.over}
        </div>
      )}

      {lastSettled && (
        <div className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-edge bg-surface-muted/70 px-3 py-2 text-xs">
          <div className="min-w-0">
            <p className="font-semibold text-ink-primary">
              Last settled: Inn {lastSettled.innings} · Ov {lastSettled.over}
            </p>
            <p className="text-[11px] text-ink-secondary">
              {lastSettled.status === 'void'
                ? 'Incomplete over — voided'
                : `Picked ${lastSettled.bucket} · Actual ${lastSettled.actualRuns ?? 0} (${lastSettled.actualBucket ?? ''})`}
            </p>
          </div>
          <span
            className={`shrink-0 rounded-lg px-2 py-1 text-xs font-extrabold tabular-nums ${
              (lastSettled.pointsAwarded ?? 0) === 10
                ? 'bg-accent text-accent-ink'
                : (lastSettled.pointsAwarded ?? 0) === 3
                  ? 'bg-info-soft text-info-ink'
                  : 'bg-surface-hover text-ink-secondary'
            }`}
          >
            {lastSettled.status === 'void' ? 'VOID' : `+${lastSettled.pointsAwarded ?? 0} pts`}
          </span>
        </div>
      )}

      {feedback && (
        <p role="status" className="mt-2.5 text-xs text-ink-secondary">
          {feedback}
        </p>
      )}

      {topStandings.length > 0 && (
        <div className="mt-3.5 border-t border-edge pt-3">
          <p className="text-[10px] font-bold uppercase tracking-wider text-ink-muted">
            Edition #{next.edition} Standings
          </p>
          <ul className="mt-1.5 space-y-1 text-xs tabular-nums">
            {topStandings.map((entry) => {
              const isMe = currentUser?.id === entry.userId;
              return (
                <li
                  key={entry.userId}
                  className={`flex items-center justify-between rounded-lg px-2 py-1 ${
                    isMe ? 'bg-accent/12 font-bold text-accent' : 'text-ink-secondary'
                  }`}
                >
                  <span className="truncate">
                    #{entry.rank} {entry.name}
                    {isMe ? ' (You)' : ''}
                  </span>
                  <span className="shrink-0 font-semibold text-ink-primary">
                    {entry.points} pts
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}

export interface ChatPanelProps {
  messages: ChatMessage[];
  currentUser: SanitizedUser | null;
  chatText: string;
  onChatTextChange: (text: string) => void;
  onSubmitChat: (event: FormEvent<HTMLFormElement>) => void;
  pendingChatDraft: ChatDraft | null;
  chatConfirmPending: boolean;
  onConfirmChatDraft: (draft: ChatDraft) => void;
  onDismissChatDraft: () => void;
  feedback: string | null;
  submitting: boolean;
  isOffline: boolean;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) {
    return `${parts[0]![0] ?? ''}${parts[1]![0] ?? ''}`.toUpperCase();
  }
  return name.slice(0, 2).toUpperCase();
}

function formatMessageTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

const QUICK_REACTIONS = ['What a shot!', 'Huge wicket!', 'Deadly spell!', 'Sixer!'] as const;

export function ChatPanel({
  messages,
  currentUser,
  chatText,
  onChatTextChange,
  onSubmitChat,
  pendingChatDraft,
  chatConfirmPending,
  onConfirmChatDraft,
  onDismissChatDraft,
  feedback,
  submitting,
  isOffline,
}: ChatPanelProps) {
  const listRef = useRef<HTMLDivElement>(null);
  const [isAtBottom, setIsAtBottom] = useState(true);
  const [unseenCount, setUnseenCount] = useState(0);
  const prevCountRef = useRef(messages.length);

  useEffect(() => {
    const added = messages.length - prevCountRef.current;
    prevCountRef.current = messages.length;
    if (added <= 0) {
      return;
    }
    if (isAtBottom && listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    } else {
      setUnseenCount((prev) => prev + added);
    }
  }, [messages.length, isAtBottom]);

  function handleScroll() {
    const el = listRef.current;
    if (!el) {
      return;
    }
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 28;
    setIsAtBottom(nearBottom);
    if (nearBottom) {
      setUnseenCount(0);
    }
  }

  function jumpToLatest() {
    if (listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
    setIsAtBottom(true);
    setUnseenCount(0);
  }

  return (
    <section
      aria-label="Live fan chat"
      className="flex flex-col rounded-2xl border border-edge bg-surface p-5 shadow-card"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h2 className="text-xs font-bold uppercase tracking-wider text-ink-primary">
            Live Fan Chat
          </h2>
          <span className="rounded bg-surface-muted px-1.5 py-0.5 text-[10px] font-medium text-ink-secondary">
            Moderated
          </span>
        </div>
        <span className="text-[11px] tabular-nums text-ink-secondary">
          {messages.length} {messages.length === 1 ? 'message' : 'messages'}
        </span>
      </div>

      <div className="relative mt-3">
        <div
          ref={listRef}
          onScroll={handleScroll}
          aria-live="polite"
          className="max-h-[320px] min-h-[160px] space-y-2.5 overflow-y-auto rounded-xl border border-edge bg-surface-muted/60 p-3"
        >
          {messages.length === 0 ? (
            <div className="flex h-36 flex-col items-center justify-center text-center">
              <p className="text-xs font-semibold text-ink-primary">No fan messages yet</p>
              <p className="mt-1 max-w-[220px] text-[11px] text-ink-secondary">
                Be the first to talk about this over.
              </p>
            </div>
          ) : (
            messages.map((msg) => (
              <div key={msg.id} className="flex items-start gap-2.5 text-xs">
                <span
                  aria-hidden="true"
                  className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-edge bg-surface text-[10px] font-bold text-accent"
                >
                  {getInitials(msg.authorName)}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="truncate font-semibold text-ink-primary">
                      {msg.authorName}
                    </span>
                    <span className="shrink-0 text-[10px] tabular-nums text-ink-muted">
                      {formatMessageTime(msg.createdAt)}
                    </span>
                  </div>
                  <p className="mt-0.5 break-words text-ink-secondary">{msg.text}</p>
                </div>
              </div>
            ))
          )}
        </div>

        {unseenCount > 0 && !isAtBottom && (
          <button
            type="button"
            onClick={jumpToLatest}
            className="absolute bottom-2.5 left-1/2 -translate-x-1/2 rounded-full bg-accent px-3 py-1 text-[11px] font-extrabold text-accent-ink shadow-popover"
          >
            ↓ {unseenCount} new {unseenCount === 1 ? 'message' : 'messages'}
          </button>
        )}
      </div>

      {/* Quick cricket reactions — prefill composer to flow through the exact same moderated path */}
      <div className="mt-3 flex flex-wrap gap-2" aria-label="Quick cricket reactions">
        {QUICK_REACTIONS.map((reaction) => (
          <button
            key={reaction}
            type="button"
            disabled={isOffline || submitting}
            onClick={() => onChatTextChange(reaction)}
            className="min-h-[44px] rounded-xl border border-edge bg-surface-muted/70 px-3 py-2 text-xs font-semibold text-ink-primary transition hover:border-accent/60 hover:bg-surface-hover hover:text-accent active:scale-95 disabled:opacity-40"
          >
            {reaction}
          </button>
        ))}
      </div>

      {chatConfirmPending && pendingChatDraft && currentUser && (
        <div
          role="region"
          aria-label="Confirm saved chat message"
          className="mt-3 rounded-xl border border-accent/45 bg-accent/10 p-3 text-xs"
        >
          <p className="font-semibold text-accent">Signed in as {currentUser.name}</p>
          <p className="mt-1 text-ink-primary">
            Confirm sending your saved message: &ldquo;{pendingChatDraft.text}&rdquo;?
          </p>
          <div className="mt-2.5 flex gap-2">
            <button
              type="button"
              disabled={submitting || isOffline}
              onClick={() => onConfirmChatDraft(pendingChatDraft)}
              className="min-h-[44px] flex-1 rounded-lg bg-accent px-3 py-1.5 font-bold text-accent-ink transition hover:bg-accent-hover"
            >
              {submitting ? 'Sending…' : 'Confirm & send'}
            </button>
            <button
              type="button"
              onClick={onDismissChatDraft}
              className="min-h-[44px] rounded-lg border border-edge-strong bg-surface px-3 py-1.5 text-ink-secondary hover:text-ink-primary"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      <form onSubmit={onSubmitChat} className="mt-3 flex gap-2">
        <label htmlFor="fan-chat-input" className="sr-only">
          Write a match chat message
        </label>
        <input
          id="fan-chat-input"
          type="text"
          maxLength={280}
          disabled={isOffline}
          value={chatText}
          onChange={(e) => onChatTextChange(e.target.value)}
          placeholder={
            isOffline
              ? 'Offline — chat resumes when reconnected'
              : currentUser
                ? 'Cheer for your team…'
                : 'Type a message (sign in to send)…'
          }
          className="min-h-[44px] min-w-0 flex-1 rounded-xl border border-edge-strong bg-surface-muted/60 px-3 py-2 text-xs text-ink-primary placeholder-ink-muted focus:border-accent focus:bg-surface focus:outline-none focus:ring-1 focus:ring-accent disabled:opacity-50"
        />
        <button
          type="submit"
          disabled={submitting || isOffline || chatText.trim().length === 0}
          className="min-h-[44px] shrink-0 rounded-xl bg-accent px-4 py-2 text-xs font-extrabold text-accent-ink transition hover:bg-accent-hover active:scale-95 disabled:cursor-not-allowed disabled:bg-surface-muted disabled:text-ink-muted"
        >
          Send
        </button>
      </form>

      {feedback && (
        <p role="alert" className="mt-2 text-xs text-wicket-ink">
          {feedback}
        </p>
      )}
    </section>
  );
}
