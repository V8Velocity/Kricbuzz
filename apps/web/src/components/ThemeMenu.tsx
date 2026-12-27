import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import type { ThemePreference } from '../lib/theme';
import { useTheme } from './ThemeProvider';

const THEME_OPTIONS: Array<{ value: ThemePreference; label: string }> = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'system', label: 'System' },
];

function SunIcon({ className = 'h-4 w-4' }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
    </svg>
  );
}

function MoonIcon({ className = 'h-4 w-4' }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
    </svg>
  );
}

function SystemIcon({ className = 'h-4 w-4' }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect width="20" height="14" x="2" y="3" rx="2" />
      <path d="M8 21h8M12 17v4" />
    </svg>
  );
}

function CheckIcon({ className = 'h-4 w-4' }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}

export function ThemeMenu() {
  const { preference, resolvedTheme, setPreference } = useTheme();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const menuId = useId();

  useEffect(() => {
    if (!open) {
      return;
    }
    const handlePointer = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setOpen(false);
        triggerRef.current?.focus({ preventScroll: true });
      }
    };
    document.addEventListener('mousedown', handlePointer);
    window.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handlePointer);
      window.removeEventListener('keydown', handleKey);
    };
  }, [open]);

  // Focus the currently selected theme item when opened via keyboard/click
  useEffect(() => {
    if (!open) {
      return;
    }
    const selectedIndex = THEME_OPTIONS.findIndex((o) => o.value === preference);
    const target = itemRefs.current[selectedIndex >= 0 ? selectedIndex : 0];
    const timer = window.setTimeout(() => target?.focus({ preventScroll: true }), 10);
    return () => window.clearTimeout(timer);
  }, [open, preference]);

  function handleMenuKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const currentIndex = itemRefs.current.findIndex((el) => el === document.activeElement);
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      const next = (currentIndex + 1 + THEME_OPTIONS.length) % THEME_OPTIONS.length;
      itemRefs.current[next]?.focus();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      const prev = (currentIndex - 1 + THEME_OPTIONS.length) % THEME_OPTIONS.length;
      itemRefs.current[prev]?.focus();
    } else if (event.key === 'Home') {
      event.preventDefault();
      itemRefs.current[0]?.focus();
    } else if (event.key === 'End') {
      event.preventDefault();
      itemRefs.current[THEME_OPTIONS.length - 1]?.focus();
    } else if (event.key === 'Tab') {
      setOpen(false);
    }
  }

  function handleSelect(next: ThemePreference) {
    setPreference(next);
    setOpen(false);
    triggerRef.current?.focus({ preventScroll: true });
  }

  const isDark = resolvedTheme === 'dark';

  return (
    <div className="relative" ref={containerRef}>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={`Color theme: ${preference} (${resolvedTheme} active)`}
        title={`Theme: ${preference}`}
        className="group -mx-1 inline-flex h-11 w-11 items-center justify-center rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-accent sm:mx-0"
      >
        <span
          className={`relative inline-flex h-8 w-8 items-center justify-center rounded-lg border transition active:scale-95 sm:h-9 sm:w-9 ${
            open
              ? 'border-accent/60 bg-accent/10 text-accent'
              : 'border-edge bg-surface-muted/80 text-ink-secondary group-hover:border-edge-strong group-hover:bg-surface-hover group-hover:text-ink-primary'
          }`}
        >
          <span className="relative h-4 w-4">
            <SunIcon
              className={`absolute inset-0 h-4 w-4 transition-all duration-200 ${
                isDark ? 'rotate-90 scale-75 opacity-0' : 'rotate-0 scale-100 opacity-100'
              }`}
            />
            <MoonIcon
              className={`absolute inset-0 h-4 w-4 transition-all duration-200 ${
                isDark ? 'rotate-0 scale-100 opacity-100' : '-rotate-90 scale-75 opacity-0'
              }`}
            />
          </span>
        </span>
      </button>

      {open && (
        <div
          id={menuId}
          role="menu"
          aria-label="Theme preference"
          onKeyDown={handleMenuKeyDown}
          className="animate-menu-enter absolute right-0 mt-1.5 w-44 rounded-xl border border-edge bg-surface p-1.5 shadow-popover"
        >
          {THEME_OPTIONS.map((option, idx) => {
            const selected = preference === option.value;
            return (
              <button
                key={option.value}
                ref={(el) => {
                  itemRefs.current[idx] = el;
                }}
                type="button"
                role="menuitemradio"
                aria-checked={selected}
                onClick={() => handleSelect(option.value)}
                className={`flex min-h-[44px] w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-xs font-semibold transition active:scale-[0.98] ${
                  selected ? 'bg-accent/12 text-accent' : 'text-ink-primary hover:bg-surface-muted'
                }`}
              >
                <span className="inline-flex items-center gap-2.5">
                  {option.value === 'light' && <SunIcon className="h-4 w-4 shrink-0" />}
                  {option.value === 'dark' && <MoonIcon className="h-4 w-4 shrink-0" />}
                  {option.value === 'system' && <SystemIcon className="h-4 w-4 shrink-0" />}
                  <span>{option.label}</span>
                </span>
                {selected && <CheckIcon className="h-3.5 w-3.5 shrink-0 text-accent" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
