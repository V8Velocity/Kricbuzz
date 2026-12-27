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
      className="fixed inset-0 z-50 flex items-center justify-center p-4 backdrop-blur-sm"
      style={{ backgroundColor: 'var(--backdrop-scrim)' }}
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
        className="animate-menu-enter w-full max-w-md rounded-2xl border border-edge bg-surface p-6 shadow-popover"
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-widest text-accent">
              Krikbuzz Live Account
            </p>
            <h2
              id={titleId}
              className="mt-1 font-display text-2xl font-bold tracking-wide text-ink-primary"
            >
              {mode === 'login' ? 'Sign in to play along' : 'Create your fan account'}
            </h2>
            <p id={descId} className="mt-1 text-xs text-ink-secondary">
              Live scores are always free to watch. Sign in to lock over predictions and join match
              chat.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            aria-label="Close authentication dialog"
            className="min-h-[44px] min-w-[44px] rounded-lg border border-edge bg-surface-muted px-3 py-1.5 text-xs font-medium text-ink-secondary transition hover:border-edge-strong hover:text-ink-primary focus:outline-none focus:ring-2 focus:ring-accent disabled:opacity-50"
          >
            Esc
          </button>
        </div>

        {contextNotice && (
          <div className="mt-4 rounded-xl border border-accent/40 bg-accent/10 px-3.5 py-2.5 text-xs text-accent">
            {contextNotice}
          </div>
        )}

        <div
          role="tablist"
          aria-label="Authentication mode"
          className="mt-5 grid grid-cols-2 rounded-xl border border-edge bg-surface-muted p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'login'}
            onClick={() => {
              setMode('login');
              setError(null);
            }}
            className={`min-h-[40px] rounded-lg px-3 py-2 text-xs font-semibold transition focus:outline-none focus:ring-2 focus:ring-accent ${
              mode === 'login'
                ? 'bg-accent text-accent-ink'
                : 'text-ink-secondary hover:text-ink-primary'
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
            className={`min-h-[40px] rounded-lg px-3 py-2 text-xs font-semibold transition focus:outline-none focus:ring-2 focus:ring-accent ${
              mode === 'signup'
                ? 'bg-accent text-accent-ink'
                : 'text-ink-secondary hover:text-ink-primary'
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
              <label htmlFor="auth-name" className="block text-xs font-medium text-ink-secondary">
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
                className="mt-1.5 min-h-[44px] w-full rounded-xl border border-edge-strong bg-surface-muted/60 px-3.5 py-2.5 text-sm text-ink-primary placeholder-ink-muted focus:border-accent focus:bg-surface focus:outline-none focus:ring-1 focus:ring-accent"
              />
            </div>
          )}

          <div>
            <label htmlFor="auth-email" className="block text-xs font-medium text-ink-secondary">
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
              className="mt-1.5 min-h-[44px] w-full rounded-xl border border-edge-strong bg-surface-muted/60 px-3.5 py-2.5 text-sm text-ink-primary placeholder-ink-muted focus:border-accent focus:bg-surface focus:outline-none focus:ring-1 focus:ring-accent"
            />
          </div>

          <div>
            <label htmlFor="auth-password" className="block text-xs font-medium text-ink-secondary">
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
              className="mt-1.5 min-h-[44px] w-full rounded-xl border border-edge-strong bg-surface-muted/60 px-3.5 py-2.5 text-sm text-ink-primary placeholder-ink-muted focus:border-accent focus:bg-surface focus:outline-none focus:ring-1 focus:ring-accent"
            />
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-xl border border-wicket/50 bg-wicket-soft px-3.5 py-2.5 text-xs text-wicket-ink"
            >
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="min-h-[44px] w-full rounded-xl bg-accent px-4 py-2.5 text-sm font-bold text-accent-ink transition hover:bg-accent-hover active:scale-[0.99] focus:outline-none focus:ring-2 focus:ring-accent focus:ring-offset-2 focus:ring-offset-surface disabled:cursor-not-allowed disabled:opacity-60"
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
