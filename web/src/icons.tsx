import type { ReactNode } from 'react';

// Drawn lines, 20 by 20. They only decorate: whatever they stand for is also said in words.

const PATHS = {
  boards:
    'M4 5.5A1.5 1.5 0 0 1 5.5 4h9A1.5 1.5 0 0 1 16 5.5v9a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 4 14.5zM8 4v12M12 4v7',
  open: 'M8 5H5.5A1.5 1.5 0 0 0 4 6.5v8A1.5 1.5 0 0 0 5.5 16h8a1.5 1.5 0 0 0 1.5-1.5V12M11.5 4H16v4.5M16 4l-6.5 6.5',
  move: 'M4 10h11M11 6l4 4-4 4',
  bin: 'M4 6h12M8 6V4.500h4V6M5.5 6l.7 9.500h7.600l.7-9.500M8.5 9v4M11.5 9v4',
  close: 'M5 5l10 10M15 5L5 15',
  more: 'M5 10h.01M10 10h.01M15 10h.01',
  plus: 'M10 4.5v11M4.5 10h11',
  tag: 'M3.5 4.5v5.3l6.9 6.9a1.5 1.5 0 0 0 2.1 0l4.2-4.2a1.5 1.5 0 0 0 0-2.1L9.8 3.5H4.5a1 1 0 0 0-1 1zM7 7h.01',
  sliders: 'M3.5 6h7M14.5 6h2M3.5 14h2M9.5 14h7M12.5 4v4M7.5 12v4',
  date: 'M4 6.5a1.5 1.5 0 0 1 1.5-1.5h9A1.5 1.5 0 0 1 16 6.5v8a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 4 14.5zM4 8.5h12M7 3.5V6M13 3.5V6',
  late: 'M10 6v4.5l2.5 1.5M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0z',
  check:
    'M4 5.5A1.5 1.5 0 0 1 5.5 4h9A1.5 1.5 0 0 1 16 5.5v9a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 4 14.5zM7 10l2.2 2.2L13 8',
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name }: { name: IconName }) {
  return (
    <svg className="icon-line" viewBox="0 0 20 20" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}

export function Logo({ children }: { children?: ReactNode }) {
  return (
    <span className="logo">
      <svg viewBox="0 0 32 32" aria-hidden="true">
        <rect width="32" height="32" rx="8" className="logo-back" />
        <rect x="7" y="7" width="6" height="18" rx="2" className="logo-bar" />
        <rect x="15" y="7" width="5" height="10" rx="2" className="logo-bar" />
        <circle cx="24" cy="9.5" r="2.5" className="logo-dot" />
      </svg>
      {children}
    </span>
  );
}

const TINTS = 8;

/** A board's colour, worked out from its id so it is the same everywhere. */
export function tintOf(id: string): string {
  let sum = 0;
  for (const letter of id) sum = (sum * 31 + letter.charCodeAt(0)) % 9973;
  return `tint-${sum % TINTS}`;
}
