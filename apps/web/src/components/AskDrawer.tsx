import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import type { AskEvidenceRef, AskResponse } from '@krikbuzz/shared';
import { ApiClientError, askMatch } from '../lib/api';

export interface AskDrawerProps {
  open: boolean;
  matchId: string;
  matchTitle: string;
  battingTeamName: string;
  isChase: boolean;
  authToken: string | null;
  isOffline: boolean;
  onClose: () => void;
  onSelectEvidence?: (ref: AskEvidenceRef) => void;
}

export function buildAskStarterPrompts(params: {
  battingTeamName: string;
  isChase: boolean;
}): string[] {
  const { battingTeamName, isChase } = params;
  return [
    'Who is the top scorer?',
    'Abhi score aur run rate kya hai?',
    isChase
      ? `${battingTeamName} ko jeetne ke liye kitne runs chahiye?`
      : `${battingTeamName} ke kitne boundaries aur wickets hue?`,
    'How many runs came off the last over?',
  ];
}

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  0: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function AskDrawer({
  open,
  matchId,
  matchTitle,
  battingTeamName,
  isChase,
  authToken,
  isOffline,
  onClose,
  onSelectEvidence,
}: AskDrawerProps) {
  const starterPrompts = buildAskStarterPrompts({ battingTeamName, isChase });
  const [question, setQuestion] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<
    Array<{ q: string; res: AskResponse; answeredAt: string }>
  >([]);
  const [voiceLang, setVoiceLang] = useState<'en-IN' | 'hi-IN'>('en-IN');
  const [listening, setListening] = useState(false);
  const [voiceStatus, setVoiceStatus] = useState<string | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const voiceSupported = getSpeechRecognitionCtor() !== null;

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) {
      return;
    }
    const timer = window.setTimeout(() => inputRef.current?.focus(), 20);
    return () => window.clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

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

  function toggleVoiceCapture() {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setVoiceStatus('Voice capture is unavailable in this browser. Type your question below.');
      return;
    }

    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }

    try {
      const rec = new Ctor();
      rec.lang = voiceLang;
      rec.interimResults = true;
      rec.maxAlternatives = 1;
      rec.onresult = (ev) => {
        const transcript = Array.from(
          { length: ev.results.length },
          (_, i) => ev.results[i]?.[0]?.transcript ?? '',
        )
          .join(' ')
          .trim();
        if (transcript) {
          setQuestion(transcript);
        }
      };
      rec.onerror = (ev) => {
        setListening(false);
        setVoiceStatus(
          ev.error === 'not-allowed'
            ? 'Microphone permission denied. You can still type your question below.'
            : 'Voice capture stopped. Edit or type your question below.',
        );
      };
      rec.onend = () => {
        setListening(false);
      };
      recognitionRef.current = rec;
      setVoiceStatus(
        'Listening… transcript appears in the input box so you can edit before sending.',
      );
      setListening(true);
      rec.start();
    } catch {
      setListening(false);
      setVoiceStatus('Unable to start microphone. Type your question below.');
    }
  }

  function readAnswerAloud(text: string) {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      return;
    }
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = voiceLang;
    window.speechSynthesis.speak(utter);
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
              {starterPrompts.map((prompt) => (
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
                  {item.res.evidence && item.res.evidence.length > 0 && (
                    <div className="mt-2.5 flex flex-wrap items-center gap-2">
                      {item.res.evidence.slice(0, 2).map((ev, eIdx) => (
                        <button
                          key={`${ev.label}-${eIdx}`}
                          type="button"
                          onClick={() => {
                            onSelectEvidence?.(ev);
                            onClose();
                          }}
                          className="min-h-[36px] rounded-lg border border-limeAccent/40 bg-limeAccent/10 px-2.5 py-1 text-xs font-semibold text-limeAccent hover:bg-limeAccent/20"
                        >
                          ↗ {ev.label}
                        </button>
                      ))}
                      {typeof window !== 'undefined' && 'speechSynthesis' in window && (
                        <button
                          type="button"
                          onClick={() => readAnswerAloud(item.res.answer)}
                          className="min-h-[36px] rounded-lg border border-slate-700 bg-panel px-2.5 py-1 text-xs font-semibold text-slate-300 hover:text-white"
                        >
                          🔊 Read aloud
                        </button>
                      )}
                    </div>
                  )}
                  <details className="mt-2 text-[10px] text-slate-500">
                    <summary className="cursor-pointer select-none hover:text-slate-300">
                      Technical details
                    </summary>
                    <p className="mt-1 tabular-nums text-slate-400">
                      {item.res.asOfSeq !== undefined ? `Seq #${item.res.asOfSeq} · ` : ''}
                      {item.res.source ?? 'deterministic'}
                    </p>
                  </details>
                </article>
              ))}
            </div>
          )}
        </div>

        <form onSubmit={handleFormSubmit} className="border-t border-slate-800 bg-canvas/70 p-4">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="flex items-center gap-1">
              <span className="text-slate-400">Voice:</span>
              {(['en-IN', 'hi-IN'] as const).map((code) => (
                <button
                  key={code}
                  type="button"
                  onClick={() => setVoiceLang(code)}
                  className={`rounded px-2 py-0.5 font-semibold ${
                    voiceLang === code
                      ? 'bg-limeAccent/20 text-limeAccent'
                      : 'border border-slate-700 bg-panel text-slate-400'
                  }`}
                >
                  {code === 'en-IN' ? 'English (IN)' : 'Hindi'}
                </button>
              ))}
            </div>
            <button
              type="button"
              disabled={isOffline || !voiceSupported}
              onClick={toggleVoiceCapture}
              className={`rounded-lg border px-2.5 py-1 font-bold transition disabled:opacity-40 ${
                listening
                  ? 'border-[#E5484D] bg-[#E5484D]/20 text-red-100'
                  : 'border-slate-700 bg-panel text-slate-200 hover:border-limeAccent hover:text-limeAccent'
              }`}
            >
              {!voiceSupported ? 'Mic unsupported' : listening ? '■ Stop mic' : '🎤 Speak'}
            </button>
          </div>
          {voiceStatus && <p className="mb-2 text-[11px] text-slate-400">{voiceStatus}</p>}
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
