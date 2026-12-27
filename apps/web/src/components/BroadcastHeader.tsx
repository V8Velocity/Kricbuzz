import { useEffect, useRef, useState } from 'react';
import type { SanitizedUser } from '@krikbuzz/shared';
import { STREAM_STATUS_LABELS, type StreamConnectionState } from '../lib/streamState';
import { KrikbuzzLogo } from './BrandAndFlags';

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
      ? 'bg-amber-400'
      : connectionState === 'live'
        ? 'bg-limeAccent'
        : connectionState === 'catching_up'
          ? 'bg-sky-400 animate-pulse'
          : connectionState === 'reconnecting'
            ? 'bg-amber-400 animate-pulse'
            : 'bg-wicketRed';

  return (
    <header className="safe-top sticky top-0 z-30 border-b border-slate-800/90 bg-panel/95 backdrop-blur-md">
      <div className="mx-auto flex h-14 max-w-[1280px] items-center justify-between gap-1.5 px-2.5 sm:gap-2 sm:px-5">
        <div className="flex shrink-0 items-center gap-6">
          <button
            type="button"
            onClick={() => onSelectSection('match')}
            className="shrink-0 rounded-lg text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-limeAccent"
            aria-label="Krikbuzz Live home — Match centre"
          >
            <KrikbuzzLogo compact />
          </button>

          <nav aria-label="Primary navigation" className="hidden items-center gap-1 lg:flex">
            <button
              type="button"
              onClick={() => onSelectSection('match')}
              aria-current={activeSection === 'match' ? 'page' : undefined}
              className={`relative rounded-lg px-3 py-2 text-sm font-semibold transition ${
                activeSection === 'match'
                  ? 'text-white'
                  : 'text-slate-400 hover:bg-slate-800/60 hover:text-slate-100'
              }`}
            >
              Match centre
              {activeSection === 'match' && (
                <span className="absolute inset-x-3 -bottom-[9px] h-[2px] rounded-full bg-limeAccent" />
              )}
            </button>
            <button
              type="button"
              onClick={() => onSelectSection('leaderboard')}
              aria-current={activeSection === 'leaderboard' ? 'page' : undefined}
              className={`relative rounded-lg px-3 py-2 text-sm font-semibold transition ${
                activeSection === 'leaderboard'
                  ? 'text-white'
                  : 'text-slate-400 hover:bg-slate-800/60 hover:text-slate-100'
              }`}
            >
              Leaderboard
              {activeSection === 'leaderboard' && (
                <span className="absolute inset-x-3 -bottom-[9px] h-[2px] rounded-full bg-limeAccent" />
              )}
            </button>
            <button
              type="button"
              onClick={onOpenAsk}
              className="inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold text-slate-300 transition hover:bg-slate-800/60 hover:text-limeAccent"
            >
              <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-limeAccent" />
              Ask the match
            </button>
          </nav>
        </div>

        <div className="flex shrink-0 items-center gap-1 sm:gap-2.5">
          <span
            role="status"
            aria-live="polite"
            className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-slate-700/90 bg-canvas/90 px-2 py-0.5 text-[10px] font-semibold text-slate-200 sm:gap-1.5 sm:px-2.5 sm:py-1 sm:text-[11px]"
          >
            <span className={`h-1.5 w-1.5 rounded-full sm:h-2 sm:w-2 ${dotClass}`} />
            <span>{effectiveLabel}</span>
            {connectionState === 'reconnecting' && reconnectAttempt > 0 && (
              <span className="hidden tabular-nums text-slate-400 sm:inline">
                #{reconnectAttempt}
              </span>
            )}
          </span>

          {/* Bell / Wicket alert control */}
          <div className="relative" ref={bellRef}>
            <button
              type="button"
              onClick={() => setBellOpen((prev) => !prev)}
              aria-expanded={bellOpen}
              aria-haspopup="dialog"
              aria-label="Match alerts"
              className={`relative inline-flex h-8 w-8 items-center justify-center rounded-lg border transition sm:h-9 sm:w-9 ${
                wicketAlertsEnabled
                  ? 'border-limeAccent/50 bg-limeAccent/10 text-limeAccent'
                  : 'border-slate-700/80 bg-canvas text-slate-300 hover:border-slate-500 hover:text-white'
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
                <span className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-limeAccent" />
              )}
            </button>

            {bellOpen && (
              <div
                role="dialog"
                aria-label="Wicket alert preferences"
                className="absolute right-0 mt-2 w-72 rounded-xl border border-slate-700 bg-panel p-4 shadow-2xl"
              >
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-xs font-bold uppercase tracking-wider text-white">
                    Wicket Alerts
                  </h2>
                  <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-medium text-slate-300">
                    Foreground
                  </span>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
                  Highlight incoming wickets live while this match centre tab is open. Background
                  Web Push notifications activate in Phase 11.
                </p>
                <button
                  type="button"
                  onClick={onToggleWicketAlerts}
                  aria-pressed={wicketAlertsEnabled}
                  className={`mt-3 w-full rounded-lg px-3 py-2 text-xs font-bold transition ${
                    wicketAlertsEnabled
                      ? 'border border-slate-600 bg-canvas text-slate-200 hover:border-slate-400'
                      : 'bg-limeAccent text-canvas hover:brightness-105'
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
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-limeAccent/35 bg-limeAccent/10 px-2 text-[11px] font-semibold text-limeAccent sm:h-9 sm:px-2.5 sm:text-xs"
                title={`${currentUser.name} (${currentUser.role})`}
              >
                <span className="max-w-[54px] truncate sm:max-w-[120px]">{currentUser.name}</span>
                <span className="hidden rounded bg-canvas/90 px-1.5 py-0.5 text-[10px] uppercase tracking-wider text-slate-200 sm:inline">
                  {currentUser.role}
                </span>
              </span>
              <button
                type="button"
                onClick={onSignOut}
                className="inline-flex h-8 items-center whitespace-nowrap rounded-lg border border-slate-700 bg-canvas px-2 text-[11px] font-semibold text-slate-200 transition hover:border-slate-500 hover:text-white sm:h-9 sm:px-2.5 sm:text-xs"
              >
                Sign out
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => onOpenAuth('login')}
                className="inline-flex h-8 items-center whitespace-nowrap rounded-lg border border-slate-700 bg-canvas px-2 text-[11px] font-semibold text-slate-200 transition hover:border-slate-500 hover:text-white sm:h-9 sm:px-3 sm:text-xs"
              >
                Sign in
              </button>
              <button
                type="button"
                onClick={() => onOpenAuth('signup')}
                className="hidden h-9 items-center whitespace-nowrap rounded-lg bg-limeAccent px-3 text-xs font-bold text-canvas transition hover:brightness-105 sm:inline-flex"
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
