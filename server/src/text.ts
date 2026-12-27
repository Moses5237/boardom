/** A title or name as it is kept: one line, without spaces around it or control characters (SQLite would
 *  cut the text at a NUL). Empty when nothing in it can be seen. */
export function oneLine(raw: string): string {
  const clean = raw
    .toWellFormed()
    .replace(/\s+/g, ' ')
    .replace(/\p{Cc}/gu, '')
    .trim();
  return /[\p{L}\p{N}\p{P}\p{S}]/u.test(clean) ? clean : '';
}
