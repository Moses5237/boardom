import { useSyncExternalStore } from 'react';
import { openSession } from './api.ts';
import { LiveLink } from './live.ts';
import type { Socket } from './live.ts';

/** This tab's live connection. It runs while someone is logged in. */
export const link = new LiveLink({
  open: () => new WebSocket(`${window.location.origin.replace(/^http/, 'ws')}/api/live`) as Socket,
  session: openSession,
  visible: () => document.visibilityState === 'visible',
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') link.wake();
});
window.addEventListener('online', link.wake);

export const useLive = () => useSyncExternalStore(link.watch, () => link.live);
