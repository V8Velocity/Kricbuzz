import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import type { AuthResponse } from '@krikbuzz/shared';
import { ApiClientError, login, signup } from '../lib/api';

export type AuthDialogMode = 'login' | 'signup';

export interface AuthDialogProps {
  open: boolean;
  initialMode: AuthDialogMode;
  contextNotice: string | null;
  onClose: () => void;
  onAuthenticated: (auth: AuthResponse) => void;
}

export function AuthDialog({
  open,
  initialMode,
  contextNotice,
  onClose,
  onAuthenticated,
}: AuthDialogProps) {
  const [mode, setMode] = useState<AuthDialogMode>(initialMode);
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const titleId = useId();
  const descId = useId();
  const emailInputRef = useRef<HTMLInputElement>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setMode(initialMode);
      setError(null);
      setPassword('');
    }
  }, [open, initialMode]);

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  // Focus first field ONLY when dialog opens or switches login/signup mode (never on live ball re-renders)
  useEffect(() => {
    if (!open) {
      return;
    }
    const focusTimer = window.setTimeout(() => {
      if (mode === 'signup') {
        nameInputRef.current?.focus();
      } else {
        emailInputRef.current?.focus();
      }
    }, 10);
    return () => window.clearTimeout(focusTimer);
  }, [open, mode]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !submitting) {
        event.preventDefault();
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, submitting]);

  if (!open) {
    return null;
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      const result =
        mode === 'signup'
          ? await signup({
              name: name.trim(),
              email: email.trim(),
              password,
            })
          : await login({
              email: email.trim(),
              password,
            });
      setPassword('');
      onAuthenticated(result);
    } catch (err) {
      if (err instanceof ApiClientError) {
        setError(err.message);
      } else if (err instanceof Error) {
        setError(err.message);
      } else {
        setError('Unable to complete authentication. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-canvas/85 p-4 backdrop-blur-sm"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !submitting) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
        className="w-full max-w-md rounded-2xl border border-slate-700/90 bg-panel p-6 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-widest text-limeAccent">
              Krikbuzz Live Account
            </p>
            <h2
              id={titleId}
              className="mt-1 font-display text-2xl font-bold tracking-wide text-white"
            >
              {mode === 'login' ? 'Sign in to play along' : 'Create your fan account'}
            </h2>
            <p id={descId} className="mt-1 text-xs text-slate-400">
              Live scores are always free to watch. Sign in to lock over predictions and join match
              chat.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            aria-label="Close authentication dialog"
            className="rounded-lg border border-slate-700 bg-canvas px-2.5 py-1.5 text-xs font-medium text-slate-300 transition hover:border-slate-500 hover:text-white focus:outline-none focus:ring-2 focus:ring-limeAccent disabled:opacity-50"
          >
            Esc
          </button>
        </div>

        {contextNotice && (
          <div className="mt-4 rounded-xl border border-limeAccent/35 bg-limeAccent/10 px-3.5 py-2.5 text-xs text-limeAccent">
            {contextNotice}
          </div>
        )}

        <div
          role="tablist"
          aria-label="Authentication mode"
          className="mt-5 grid grid-cols-2 rounded-xl border border-slate-800 bg-canvas p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'login'}
            onClick={() => {
              setMode('login');
              setError(null);
            }}
            className={`rounded-lg px-3 py-2 text-xs font-semibold transition focus:outline-none focus:ring-2 focus:ring-limeAccent ${
              mode === 'login' ? 'bg-limeAccent text-canvas' : 'text-slate-300 hover:text-white'
            }`}
          >
            Sign in
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'signup'}
            onClick={() => {
              setMode('signup');
              setError(null);
            }}
            className={`rounded-lg px-3 py-2 text-xs font-semibold transition focus:outline-none focus:ring-2 focus:ring-limeAccent ${
              mode === 'signup' ? 'bg-limeAccent text-canvas' : 'text-slate-300 hover:text-white'
            }`}
          >
            Create account
          </button>
        </div>

        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="mt-5 space-y-4"
          aria-busy={submitting}
        >
          {mode === 'signup' && (
            <div>
              <label htmlFor="auth-name" className="block text-xs font-medium text-slate-300">
                Display name
              </label>
              <input
                ref={nameInputRef}
                id="auth-name"
                name="name"
                type="text"
                required
                minLength={2}
                maxLength={60}
                autoComplete="name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Aarav"
                className="mt-1.5 w-full rounded-xl border border-slate-700 bg-canvas px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-limeAccent focus:outline-none focus:ring-1 focus:ring-limeAccent"
              />
            </div>
          )}

          <div>
            <label htmlFor="auth-email" className="block text-xs font-medium text-slate-300">
              Email address
            </label>
            <input
              ref={emailInputRef}
              id="auth-email"
              name="email"
              type="email"
              required
              maxLength={254}
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="fan@example.com"
              className="mt-1.5 w-full rounded-xl border border-slate-700 bg-canvas px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-limeAccent focus:outline-none focus:ring-1 focus:ring-limeAccent"
            />
          </div>

          <div>
            <label htmlFor="auth-password" className="block text-xs font-medium text-slate-300">
              Password
            </label>
            <input
              id="auth-password"
              name="password"
              type="password"
              required
              minLength={mode === 'signup' ? 8 : 1}
              maxLength={128}
              autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={mode === 'signup' ? 'At least 8 characters' : 'Enter your password'}
              className="mt-1.5 w-full rounded-xl border border-slate-700 bg-canvas px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-limeAccent focus:outline-none focus:ring-1 focus:ring-limeAccent"
            />
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-xl border border-wicketRed/50 bg-red-950/40 px-3.5 py-2.5 text-xs text-red-200"
            >
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-xl bg-limeAccent px-4 py-2.5 text-sm font-bold text-canvas transition hover:brightness-105 focus:outline-none focus:ring-2 focus:ring-limeAccent focus:ring-offset-2 focus:ring-offset-panel disabled:cursor-not-allowed disabled:opacity-60"
          >
            {submitting
              ? mode === 'login'
                ? 'Signing in…'
                : 'Creating account…'
              : mode === 'login'
                ? 'Sign in'
                : 'Create fan account'}
          </button>
        </form>
      </div>
    </div>
  );
}
