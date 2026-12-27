export type MobileNavDestination = 'match' | 'predict' | 'chat' | 'standings' | 'ask';

export interface MobileBottomNavProps {
  active: MobileNavDestination;
  onSelect: (dest: MobileNavDestination) => void;
  predictionOver: number | null;
  chatCount: number;
}

export function MobileBottomNav({
  active,
  onSelect,
  predictionOver,
  chatCount,
}: MobileBottomNavProps) {
  const items: Array<{ id: MobileNavDestination; label: string; badge?: string }> = [
    { id: 'match', label: 'Match' },
    {
      id: 'predict',
      label: 'Predict',
      badge: predictionOver !== null ? `Ov ${predictionOver}` : undefined,
    },
    {
      id: 'chat',
      label: 'Chat',
      badge: chatCount > 0 ? String(Math.min(chatCount, 99)) : undefined,
    },
    { id: 'standings', label: 'Standings' },
    { id: 'ask', label: 'Ask' },
  ];

  return (
    <nav
      aria-label="Mobile bottom navigation"
      className="safe-bottom fixed inset-x-0 bottom-0 z-30 border-t border-edge bg-surface/95 shadow-card backdrop-blur-md lg:hidden"
    >
      <div className="grid grid-cols-5">
        {items.map((item) => {
          const isActive = active === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelect(item.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`relative flex min-h-[56px] flex-col items-center justify-center gap-0.5 px-1 py-1.5 text-[11px] font-semibold transition ${
                isActive ? 'text-accent' : 'text-ink-secondary hover:text-ink-primary'
              }`}
            >
              {isActive && (
                <span className="absolute inset-x-3 top-0 h-[2px] rounded-full bg-accent" />
              )}
              <span className="relative inline-flex items-center justify-center">
                {item.id === 'match' && (
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 24 24"
                    className="h-5 w-5"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                  >
                    <circle cx="12" cy="12" r="9" />
                    <path d="M8.5 5.5c3 4 3 9 0 13M15.5 5.5c-3 4-3 9 0 13" />
                  </svg>
                )}
                {item.id === 'predict' && (
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 24 24"
                    className="h-5 w-5"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                  >
                    <path d="M13 2 3 14h9l-1 8 10-12h-9l1-8Z" />
                  </svg>
                )}
                {item.id === 'chat' && (
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 24 24"
                    className="h-5 w-5"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                  >
                    <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
                  </svg>
                )}
                {item.id === 'standings' && (
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 24 24"
                    className="h-5 w-5"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                  >
                    <path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6M18 9h1.5a2.5 2.5 0 0 0 0-5H18M4 22h16M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22M18 2H6v7a6 6 0 0 0 12 0V2Z" />
                  </svg>
                )}
                {item.id === 'ask' && (
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 24 24"
                    className="h-5 w-5"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                  >
                    <circle cx="12" cy="12" r="9" />
                    <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3M12 17h.01" />
                  </svg>
                )}
                {item.badge && (
                  <span className="absolute -right-4 -top-2 rounded-full bg-accent px-1 text-[9px] font-extrabold leading-tight text-accent-ink tabular-nums">
                    {item.badge}
                  </span>
                )}
              </span>
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
