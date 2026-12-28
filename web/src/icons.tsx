import type { ReactNode } from 'react';

// Drawn lines, 20 by 20. They only decorate: whatever they stand for is also said in words.

const PATHS = {
  boards:
    'M4 5.5A1.5 1.5 0 0 1 5.5 4h9A1.5 1.5 0 0 1 16 5.5v9a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 4 14.5zM8 4v12M12 4v7',
  open: 'M8 5H5.5A1.5 1.5 0 0 0 4 6.5v8A1.5 1.5 0 0 0 5.5 16h8a1.5 1.5 0 0 0 1.5-1.5V12M11.5 4H16v4.5M16 4l-6.5 6.5',
  move: 'M4 10h11M11 6l4 4-4 4',
  bin: 'M4 6h12M8 6V4.5h4V6M5.5 6l.7 9.5h7.6l.7-9.5M8.5 9v4M11.5 9v4',
  close: 'M5 5l10 10M15 5L5 15',
  more: 'M5 10h.01M10 10h.01M15 10h.01',
  plus: 'M10 4.5v11M4.5 10h11',
  people:
    'M10.5 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0zM3 16c0-2.8 2.2-4.5 5-4.5s5 1.7 5 4.5M13 4.7a2.5 2.5 0 0 1 0 4.6M14.5 11.800c1.6.6 2.5 2.100 2.5 4.200',
  tag: 'M3.5 4.5v5.3l6.9 6.9a1.5 1.5 0 0 0 2.1 0l4.2-4.2a1.5 1.5 0 0 0 0-2.1L9.8 3.5H4.5a1 1 0 0 0-1 1zM7 7h.01',
  sliders: 'M3.5 6h7M14.5 6h2M3.5 14h2M9.5 14h7M12.5 4v4M7.5 12v4',
  date: 'M4 6.5a1.5 1.5 0 0 1 1.5-1.5h9A1.5 1.5 0 0 1 16 6.5v8a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 4 14.5zM4 8.5h12M7 3.5V6M13 3.5V6',
  late: 'M10 6v4.5l2.5 1.5M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0z',
  bell: 'M5.5 13.5V9a4.5 4.5 0 0 1 9 0v4.5L16 15H4zM8.500 17h3',
  comment:
    'M4 5.5A1.5 1.5 0 0 1 5.5 4h9A1.5 1.5 0 0 1 16 5.5v6a1.500 1.500 0 0 1-1.500 1.500H9l-3.500 3v-3A1.500 1.500 0 0 1 4 11.500z',
  edit: 'M4 16l.8-3.200L13 4.600l2.400 2.400-8.200 8.200zM11.500 6.100l2.400 2.400',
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
