import { useEffect, useRef, useState } from 'react';
import type { SanitizedUser } from '@krikbuzz/shared';
import { STREAM_STATUS_LABELS, type StreamConnectionState } from '../lib/streamState';
import { KrikbuzzLogo } from './BrandAndFlags';
import { ThemeMenu } from './ThemeMenu';

export type DesktopSection = 'match' | 'leaderboard';

export interface BroadcastHeaderProps {
  activeSection: DesktopSection;
  onSelectSection: (section: DesktopSection) => void;
  onOpenAsk: () => void;
  connectionState: StreamConnectionState;
  isStale: boolean;
  reconnectAttempt: number;
  wicketAlertsEnabled: boolean;
  onToggleWicketAlerts: () => void;
  currentUser: SanitizedUser | null;
  onOpenAuth: (mode: 'login' | 'signup') => void;
  onSignOut: () => void;
}

export function BroadcastHeader({
  activeSection,
  onSelectSection,
  onOpenAsk,
  connectionState,
  isStale,
  reconnectAttempt,
  wicketAlertsEnabled,
  onToggleWicketAlerts,
  currentUser,
  onOpenAuth,
  onSignOut,
}: BroadcastHeaderProps) {
  const [bellOpen, setBellOpen] = useState(false);
  const bellRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!bellOpen) {
      return;
    }
    const handlePointer = (event: MouseEvent) => {
      if (bellRef.current && !bellRef.current.contains(event.target as Node)) {
        setBellOpen(false);
      }
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setBellOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointer);
    window.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handlePointer);
      window.removeEventListener('keydown', handleKey);
    };
  }, [bellOpen]);

  const effectiveLabel =
    isStale && connectionState === 'live' ? 'Stale' : STREAM_STATUS_LABELS[connectionState];

  const dotClass =
    isStale && connectionState === 'live'
      ? 'bg-warning'
      : connectionState === 'live'
        ? 'bg-accent'
        : connectionState === 'catching_up'
          ? 'bg-info animate-pulse'
          : connectionState === 'reconnecting'
            ? 'bg-warning animate-pulse'
            : 'bg-wicket';

  return (
    <header className="safe-top sticky top-0 z-30 border-b border-edge bg-surface/95 shadow-card backdrop-blur-md">
      <div className="mx-auto flex h-14 max-w-[1280px] items-center justify-between gap-1 px-2 min-[360px]:gap-1.5 min-[360px]:px-2.5 sm:gap-2 sm:px-5">
        <div className="flex shrink-0 items-center gap-6">
          <button
            type="button"
            onClick={() => onSelectSection('match')}
            className="inline-flex min-h-[44px] shrink-0 items-center rounded-lg text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            aria-label="Krikbuzz Live home — Match centre"
          >
            <KrikbuzzLogo compact />
          </button>

          <nav aria-label="Primary navigation" className="hidden items-center gap-1 lg:flex">
            <button
              type="button"
              onClick={() => onSelectSection('match')}
              aria-current={activeSection === 'match' ? 'page' : undefined}
              className={`relative min-h-[44px] rounded-lg px-3 py-2 text-sm font-semibold transition ${
                activeSection === 'match'
                  ? 'text-ink-primary'
                  : 'text-ink-secondary hover:bg-surface-muted hover:text-ink-primary'
              }`}
            >
              Match centre
              {activeSection === 'match' && (
                <span className="absolute inset-x-3 -bottom-[6px] h-[2px] rounded-full bg-accent" />
              )}
            </button>
            <button
              type="button"
              onClick={() => onSelectSection('leaderboard')}
              aria-current={activeSection === 'leaderboard' ? 'page' : undefined}
              className={`relative min-h-[44px] rounded-lg px-3 py-2 text-sm font-semibold transition ${
                activeSection === 'leaderboard'
                  ? 'text-ink-primary'
                  : 'text-ink-secondary hover:bg-surface-muted hover:text-ink-primary'
              }`}
            >
              Leaderboard
              {activeSection === 'leaderboard' && (
                <span className="absolute inset-x-3 -bottom-[6px] h-[2px] rounded-full bg-accent" />
              )}
            </button>
            <button
              type="button"
              onClick={onOpenAsk}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold text-ink-secondary transition hover:bg-surface-muted hover:text-accent"
            >
              <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-accent" />
              Ask the match
            </button>
          </nav>
        </div>

        <div className="flex shrink-0 items-center gap-0.5 min-[360px]:gap-1 sm:gap-2">
          <span
            role="status"
            aria-live="polite"
            className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-edge bg-surface-muted px-1.5 py-0.5 text-[10px] font-semibold text-ink-primary min-[360px]:px-2 sm:gap-1.5 sm:px-2.5 sm:py-1 sm:text-[11px]"
          >
            <span className={`h-1.5 w-1.5 rounded-full sm:h-2 sm:w-2 ${dotClass}`} />
            <span>{effectiveLabel}</span>
            {connectionState === 'reconnecting' && reconnectAttempt > 0 && (
              <span className="hidden tabular-nums text-ink-muted sm:inline">
                #{reconnectAttempt}
              </span>
            )}
          </span>

          {/* Theme Switcher (Light / Dark / System) */}
          <ThemeMenu />

          {/* Bell / Wicket alert control */}
          <div className="relative" ref={bellRef}>
            <button
              type="button"
              onClick={() => setBellOpen((prev) => !prev)}
              aria-expanded={bellOpen}
              aria-haspopup="dialog"
              aria-label="Match alerts"
              className="group -mx-1 inline-flex h-11 w-11 items-center justify-center rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-accent sm:mx-0"
            >
              <span
                className={`relative inline-flex h-8 w-8 items-center justify-center rounded-lg border transition active:scale-95 sm:h-9 sm:w-9 ${
                  wicketAlertsEnabled || bellOpen
                    ? 'border-accent/55 bg-accent/10 text-accent'
                    : 'border-edge bg-surface-muted/80 text-ink-secondary group-hover:border-edge-strong group-hover:bg-surface-hover group-hover:text-ink-primary'
                }`}
              >
                <svg
                  aria-hidden="true"
                  viewBox="0 0 24 24"
                  className="h-4 w-4"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                >
                  <path d="M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
                  <path d="M13.73 21a2 2 0 0 1-3.46 0" />
                </svg>
                {wicketAlertsEnabled && (
                  <span className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-accent" />
                )}
              </span>
            </button>

            {bellOpen && (
              <div
                role="dialog"
                aria-label="Wicket alert preferences"
                className="animate-menu-enter absolute right-0 mt-1.5 w-72 rounded-xl border border-edge bg-surface p-4 shadow-popover"
              >
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-xs font-bold uppercase tracking-wider text-ink-primary">
                    Wicket Alerts
                  </h2>
                  <span className="rounded bg-surface-muted px-1.5 py-0.5 text-[10px] font-medium text-ink-secondary">
                    Foreground
                  </span>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-ink-secondary">
                  Highlight incoming wickets live while this match centre tab is open. Background
                  Web Push notifications activate in Phase 11.
                </p>
                <button
                  type="button"
                  onClick={onToggleWicketAlerts}
                  aria-pressed={wicketAlertsEnabled}
                  className={`mt-3 min-h-[44px] w-full rounded-lg px-3 py-2 text-xs font-bold transition active:scale-[0.98] ${
                    wicketAlertsEnabled
                      ? 'border border-edge-strong bg-surface-muted text-ink-primary hover:bg-surface-hover'
                      : 'bg-accent text-accent-ink hover:bg-accent-hover'
                  }`}
                >
                  {wicketAlertsEnabled
                    ? 'Disable foreground wicket banner'
                    : 'Enable foreground wicket banner'}
                </button>
              </div>
            )}
          </div>

          {/* Account Controls */}
          {currentUser ? (
            <div className="flex items-center gap-1 sm:gap-1.5">
              <span
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-accent/35 bg-accent/10 px-2 text-[11px] font-semibold text-accent sm:h-9 sm:px-2.5 sm:text-xs"
                title={`${currentUser.name} (${currentUser.role})`}
              >
                <span className="max-w-[46px] truncate min-[375px]:max-w-[60px] sm:max-w-[120px]">
                  {currentUser.name}
                </span>
                <span className="hidden rounded bg-surface px-1.5 py-0.5 text-[10px] uppercase tracking-wider text-ink-secondary sm:inline">
                  {currentUser.role}
                </span>
              </span>
              <button
                type="button"
                onClick={onSignOut}
                className="inline-flex h-11 items-center whitespace-nowrap rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <span className="inline-flex h-8 items-center rounded-lg border border-edge bg-surface-muted px-2 text-[11px] font-semibold text-ink-primary transition hover:border-edge-strong hover:bg-surface-hover active:scale-95 sm:h-9 sm:px-2.5 sm:text-xs">
                  Sign out
                </span>
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => onOpenAuth('login')}
                className="inline-flex h-11 items-center whitespace-nowrap rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <span className="inline-flex h-8 items-center rounded-lg border border-edge bg-surface-muted px-2 text-[11px] font-semibold text-ink-primary transition hover:border-edge-strong hover:bg-surface-hover active:scale-95 sm:h-9 sm:px-3 sm:text-xs">
                  Sign in
                </span>
              </button>
              <button
                type="button"
                onClick={() => onOpenAuth('signup')}
                className="hidden h-9 items-center whitespace-nowrap rounded-lg bg-accent px-3 text-xs font-bold text-accent-ink transition hover:bg-accent-hover active:scale-95 sm:inline-flex"
              >
                Join
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
