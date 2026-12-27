/**
 * Original angled K broadcast emblem, confident Krikbuzz Live wordmark,
 * crisp inline SVG team flags, and accessible multi-cue (shape + text + color) delivery chips.
 */

export function KrikbuzzLogo({ compact = false }: { compact?: boolean }) {
  return (
    <div className="flex shrink-0 items-center gap-1.5 sm:gap-2.5">
      <svg
        aria-hidden="true"
        viewBox="0 0 40 40"
        className="h-7 w-7 shrink-0 sm:h-9 sm:w-9"
        fill="none"
      >
        <rect
          x="1"
          y="1"
          width="38"
          height="38"
          rx="9"
          fill="#13191F"
          stroke="#2A3543"
          strokeWidth="1.5"
        />
        <path
          d="M11 8.5H17.5L15.1 20.4L24.8 8.5H31.8L20.4 20.6L29.2 31.5H22.2L14.9 22.3L13.1 31.5H6.8L11 8.5Z"
          fill="#C5FF45"
        />
        <path d="M27.6 8.5H31.8L29.6 11.4H25.4L27.6 8.5Z" fill="#FFFFFF" fillOpacity="0.65" />
      </svg>
      <div className="min-w-0 leading-none">
        <div className="flex items-baseline gap-1 whitespace-nowrap font-display text-[14px] font-extrabold uppercase tracking-wide text-ink-primary min-[360px]:text-[15px] sm:text-2xl sm:tracking-wider">
          <span>KRIKBUZZ</span>
          <span className="text-accent">LIVE</span>
        </div>
        {!compact && (
          <p className="mt-0.5 hidden text-[10px] font-medium uppercase tracking-[0.2em] text-ink-muted sm:block">
            Match Centre
          </p>
        )}
      </div>
    </div>
  );
}

export function TeamFlag({ code, size = 'md' }: { code: string; size?: 'sm' | 'md' | 'lg' }) {
  const dims = size === 'sm' ? 'h-4 w-6' : size === 'lg' ? 'h-7 w-10 sm:h-8 sm:w-12' : 'h-5 w-8';

  if (code === 'IND') {
    return (
      <svg
        aria-hidden="true"
        viewBox="0 0 36 24"
        className={`${dims} shrink-0 rounded-[4px] border border-black/15 shadow-sm dark:border-white/15`}
      >
        <rect width="36" height="8" y="0" fill="#FF9933" />
        <rect width="36" height="8" y="8" fill="#FFFFFF" />
        <rect width="36" height="8" y="16" fill="#138808" />
        <circle cx="18" cy="12" r="2.8" fill="none" stroke="#000080" strokeWidth="1" />
        <circle cx="18" cy="12" r="0.8" fill="#000080" />
      </svg>
    );
  }

  if (code === 'AUS') {
    return (
      <svg
        aria-hidden="true"
        viewBox="0 0 36 24"
        className={`${dims} shrink-0 rounded-[4px] border border-black/15 shadow-sm dark:border-white/15`}
      >
        <rect width="36" height="24" fill="#012169" />
        {/* Stylized Union canton */}
        <rect width="16" height="11" fill="#012169" />
        <path d="M0 0L16 11M16 0L0 11" stroke="#FFFFFF" strokeWidth="2" />
        <path d="M0 0L16 11M16 0L0 11" stroke="#C8102E" strokeWidth="0.9" />
        <path d="M8 0V11M0 5.5H16" stroke="#FFFFFF" strokeWidth="3" />
        <path d="M8 0V11M0 5.5H16" stroke="#C8102E" strokeWidth="1.6" />
        {/* Commonwealth & Southern Cross stars */}
        <circle cx="8" cy="17.5" r="1.9" fill="#FFFFFF" />
        <circle cx="27" cy="6" r="1.1" fill="#FFFFFF" />
        <circle cx="31" cy="10.5" r="1.1" fill="#FFFFFF" />
        <circle cx="24" cy="11.5" r="1.1" fill="#FFFFFF" />
        <circle cx="27.5" cy="17.5" r="1.2" fill="#FFFFFF" />
        <circle cx="29.5" cy="13.5" r="0.7" fill="#FFFFFF" />
      </svg>
    );
  }

  return (
    <span
      aria-hidden="true"
      className={`${dims} inline-flex shrink-0 items-center justify-center rounded-[4px] border border-edge bg-surface-muted font-display text-xs font-bold text-ink-primary`}
    >
      {code}
    </span>
  );
}

export interface DeliveryChipProps {
  outcomeCode: string;
  isWicket: boolean;
  isBoundary: boolean;
  legalBall?: boolean;
  size?: 'sm' | 'md';
  /** Use 'dark' inside the always-dark photographic stadium scoreboard hero. */
  surface?: 'auto' | 'dark';
}

/**
 * Distinct shape + text + color delivery chip (never relies on color alone):
 * - Wicket: sharp chamfered square/badge with crimson border
 * - Six: solid accent rounded-square with high-contrast text
 * - Four: double-accent pill
 * - Extra: dashed amber pill
 * - Dot / 1-3 runs: restrained circle
 */
export function DeliveryChip({
  outcomeCode,
  isWicket,
  isBoundary,
  legalBall = true,
  size = 'md',
  surface = 'auto',
}: DeliveryChipProps) {
  const sizeClass = size === 'sm' ? 'h-6 min-w-6 px-1.5 text-[11px]' : 'h-7 min-w-7 px-2 text-xs';

  const isSix = isBoundary && (outcomeCode === '6' || outcomeCode.endsWith('+6'));
  const isFour = isBoundary && !isSix;
  const isExtra =
    !legalBall ||
    outcomeCode.includes('Wd') ||
    outcomeCode.includes('Nb') ||
    outcomeCode.endsWith('b') ||
    outcomeCode.endsWith('lb');

  const onDarkHero = surface === 'dark';

  if (isWicket) {
    return (
      <span
        aria-label={`Wicket: ${outcomeCode}`}
        className={`relative inline-flex shrink-0 items-center justify-center rounded-[4px] border-2 font-display font-extrabold tracking-wide tabular-nums ${
          onDarkHero
            ? 'border-[#FF7373] bg-[#E5484D]/25 text-[#FEE2E2]'
            : 'border-wicket bg-wicket-soft text-wicket-ink'
        } ${sizeClass}`}
        title={`Wicket (${outcomeCode})`}
      >
        {outcomeCode}
      </span>
    );
  }

  if (isSix) {
    return (
      <span
        aria-label="Six runs"
        className={`relative inline-flex shrink-0 items-center justify-center rounded-md font-display font-extrabold shadow-sm tabular-nums ${
          onDarkHero
            ? 'bg-limeAccent text-[#090D11] ring-1 ring-limeAccent/60'
            : 'bg-boundary text-accent-ink ring-1 ring-boundary/35'
        } ${sizeClass}`}
        title="Six runs"
      >
        {outcomeCode}
      </span>
    );
  }

  if (isFour) {
    return (
      <span
        aria-label="Four runs"
        className={`relative inline-flex shrink-0 items-center justify-center rounded-full border-2 font-display font-extrabold tabular-nums ${
          onDarkHero
            ? 'border-limeAccent bg-limeAccent/15 text-limeAccent'
            : 'border-boundary bg-boundary-soft text-boundary-ink'
        } ${sizeClass}`}
        title="Four runs"
      >
        {outcomeCode}
      </span>
    );
  }

  if (isExtra) {
    return (
      <span
        aria-label={`Extra: ${outcomeCode}`}
        className={`relative inline-flex shrink-0 items-center justify-center rounded-full border border-dashed font-semibold tabular-nums ${
          onDarkHero
            ? 'border-amber-400/75 bg-amber-500/15 text-amber-200'
            : 'border-warning/75 bg-warning-soft text-warning-ink'
        } ${sizeClass}`}
        title={`Extra (${outcomeCode})`}
      >
        {outcomeCode}
      </span>
    );
  }

  return (
    <span
      aria-label={
        outcomeCode === '0' ? 'Dot ball' : `${outcomeCode} run${outcomeCode === '1' ? '' : 's'}`
      }
      className={`relative inline-flex shrink-0 items-center justify-center rounded-full border font-semibold tabular-nums ${
        onDarkHero
          ? `border-slate-700/90 bg-[#090D11]/90 ${
              outcomeCode === '0' ? 'text-slate-400' : 'text-slate-100'
            }`
          : `border-edge-strong bg-surface-muted ${
              outcomeCode === '0' ? 'text-ink-muted' : 'text-ink-primary'
            }`
      } ${sizeClass}`}
      title={outcomeCode === '0' ? 'Dot ball' : `${outcomeCode} run(s)`}
    >
      <span aria-hidden="true">{outcomeCode === '0' ? '•' : outcomeCode}</span>
    </span>
  );
}
