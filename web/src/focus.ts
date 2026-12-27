/** Moves the focus to the element with that `data-focus` once React has drawn it. */
export function focusSoon(key: string): void {
  requestAnimationFrame(() => {
    document.querySelector<HTMLElement>(`[data-focus="${key}"]`)?.focus();
  });
}
