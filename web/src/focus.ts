import { useLayoutEffect } from 'react';

/** Moves the focus to the element with that `data-focus` once React has drawn it. */
export function focusSoon(key: string): void {
  requestAnimationFrame(() => {
    document.querySelector<HTMLElement>(`[data-focus="${key}"]`)?.focus();
  });
}

/** Someone else's change may take away what has the focus. `next` says where the focus goes then. */
export function useKeepFocus(next: (was: Element) => HTMLElement | null | undefined): void {
  // Read while the page is still the old one.
  const was = document.activeElement;
  useLayoutEffect(() => {
    if (was && !was.isConnected && document.activeElement === document.body) next(was)?.focus({ preventScroll: true });
  });
}
