import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import type { AskEvidenceRef, AskResponse } from '@krikbuzz/shared';
import { ApiClientError, askMatch } from '../lib/api';

export interface AskDrawerProps {
  open: boolean;
  matchId: string;
  matchTitle: string;
  authToken: string | null;
  isOffline: boolean;
  onClose: () => void;
  onSelectEvidence?: (ref: AskEvidenceRef) => void;
}

const STARTER_PROMPTS = [
  'Who is the top scorer?',
  'Abhi score aur run rate kya hai?',
  'Kitne boundaries aur wickets hue?',
  'What happened in the last over?',
  'What is the weather forecast?',
];

export function AskDrawer({
  open,
  matchId,
  matchTitle,
  authToken,
  isOffline,
  onClose,
  onSelectEvidence,
}: AskDrawerProps) {
  const [question, setQuestion] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<
    Array<{ q: string; res: AskResponse; answeredAt: string }>
  >([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const titleId = useId();

  useEffect(() => {
    if (!open) {
      return;
    }
    const timer = window.setTimeout(() => inputRef.current?.focus(), 20);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClose]);

  if (!open) {
    return null;
  }

  async function submitQuestion(text: string) {
    const trimmed = text.trim();
    if (!trimmed || submitting || isOffline) {
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const res = await askMatch(matchId, trimmed, authToken);
      const answeredAt = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      setHistory((prev) => [{ q: trimmed, res, answeredAt }, ...prev]);
      setQuestion('');
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : 'Unable to answer right now. Please retry.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  function handleFormSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    void submitQuestion(question);
  }

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-canvas/80 backdrop-blur-sm"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="safe-top safe-bottom flex h-full w-full max-w-md flex-col border-l border-slate-800 bg-panel shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-widest text-limeAccent">
              Grounded Match Q&amp;A
            </p>
            <h2 id={titleId} className="font-display text-2xl font-extrabold text-white">
              Ask {matchTitle}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Ask the match drawer"
            className="rounded-lg border border-slate-700 bg-canvas px-2.5 py-1.5 text-xs font-semibold text-slate-300 hover:text-white"
          >
            Esc
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Try asking (English or Hinglish)
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              {STARTER_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  disabled={submitting || isOffline}
                  onClick={() => void submitQuestion(prompt)}
                  className="rounded-xl border border-slate-700 bg-canvas px-3 py-1.5 text-left text-xs text-slate-200 transition hover:border-limeAccent hover:text-limeAccent disabled:opacity-50"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-xl border border-[#E5484D]/50 bg-red-950/35 p-3 text-xs text-red-200"
            >
              {error}
            </div>
          )}

          {history.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-800 bg-canvas/70 p-5 text-xs text-slate-400">
              Every answer is computed strictly in code from persisted match facts at a consistent
              sequence number. Tap any evidence chip below an answer to inspect the source ball or
              scorecard row.
            </div>
          ) : (
            <div className="space-y-3">
              {history.map((item, idx) => (
                <article
                  key={`${item.q}-${idx}`}
                  className="rounded-xl border border-slate-800 bg-canvas p-4 text-xs"
                >
                  <div className="flex items-baseline justify-between gap-2">
                    <p className="font-semibold text-limeAccent">Q: {item.q}</p>
                    <span className="shrink-0 text-[10px] tabular-nums text-slate-500">
                      {item.answeredAt}
                    </span>
                  </div>
                  <p className="mt-2 leading-relaxed text-slate-100">{item.res.answer}</p>
                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[10px] text-slate-400">
                    {item.res.asOfSeq !== undefined && (
                      <span className="rounded bg-panel px-2 py-0.5 tabular-nums">
                        As of seq #{item.res.asOfSeq}
                      </span>
                    )}
                    {item.res.source && (
                      <span className="rounded bg-panel px-2 py-0.5 uppercase tracking-wider">
                        {item.res.source === 'ai_grounded'
                          ? 'AI Grounded'
                          : item.res.source === 'refusal'
                            ? 'Out of Scope'
                            : 'Verified Deterministic'}
                      </span>
                    )}
                  </div>
                  {item.res.evidence && item.res.evidence.length > 0 && (
                    <div className="mt-2.5 flex flex-wrap gap-1.5">
                      {item.res.evidence.map((ev, eIdx) => (
                        <button
                          key={`${ev.label}-${eIdx}`}
                          type="button"
                          onClick={() => {
                            onSelectEvidence?.(ev);
                            onClose();
                          }}
                          className="rounded-lg border border-limeAccent/40 bg-limeAccent/10 px-2 py-1 text-[11px] font-semibold text-limeAccent hover:bg-limeAccent/20"
                        >
                          ↗ {ev.label}
                        </button>
                      ))}
                    </div>
                  )}
                </article>
              ))}
            </div>
          )}
        </div>

        <form onSubmit={handleFormSubmit} className="border-t border-slate-800 bg-canvas/70 p-4">
          <div className="flex gap-2">
            <label htmlFor="ask-match-input" className="sr-only">
              Ask a question about this match
            </label>
            <input
              ref={inputRef}
              id="ask-match-input"
              type="text"
              maxLength={300}
              disabled={isOffline}
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder={
                isOffline ? 'Offline — Ask requires connection' : 'Ask about score, rate, target…'
              }
              className="min-h-[44px] min-w-0 flex-1 rounded-xl border border-slate-700 bg-panel px-3.5 py-2 text-xs text-white placeholder-slate-500 focus:border-limeAccent focus:outline-none focus:ring-1 focus:ring-limeAccent"
            />
            <button
              type="submit"
              disabled={submitting || isOffline || question.trim().length === 0}
              className="min-h-[44px] shrink-0 rounded-xl bg-limeAccent px-4 py-2 text-xs font-extrabold text-canvas disabled:opacity-50"
            >
              {submitting ? '…' : 'Ask'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
