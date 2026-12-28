// A due date is a calendar day without a time zone. Whether it has passed goes by the viewer's own day.

export function today(now = new Date()): string {
  const two = (n: number) => String(n).padStart(2, '0');
  return `${String(now.getFullYear()).padStart(4, '0')}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}

/** When something was written, on the viewer's own clock; the year only when it is another one. */
export function timeText(at: number): string {
  const when = new Date(at);
  const sameYear = when.getFullYear() === new Date().getFullYear();
  return new Intl.DateTimeFormat(undefined, {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    ...(!sameYear && { year: 'numeric' }),
  }).format(when);
}

/** As the browser's language writes it; the year only when it is another one. */
export function dayText(day: string): string {
  const sameYear = day.slice(0, 4) === today().slice(0, 4);
  return new Intl.DateTimeFormat(undefined, {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'short',
    ...(!sameYear && { year: 'numeric' }),
  }).format(new Date(`${day}T00:00:00Z`));
}
