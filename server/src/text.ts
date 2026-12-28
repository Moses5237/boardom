/** A title or name as it is kept: one line, without spaces around it or control characters (SQLite would
 *  cut the text at a NUL). Empty when nothing in it can be seen. */
export function oneLine(raw: string): string {
  const clean = raw
    .toWellFormed()
    .replace(/\s+/g, ' ')
    .replace(/\p{Cc}/gu, '')
    .trim();
  return canBeSeen(clean) ? clean : '';
}

/** Whether anything in it shows on a screen. */
export const canBeSeen = (text: string) => /[\p{L}\p{N}\p{P}\p{S}]/u.test(text);

/** Text of many lines as it is kept: every line break the same, other control characters gone. */
export function manyLines(raw: string): string {
  return raw
    .toWellFormed()
    .replace(/\r\n?/g, '\n')
    .replace(/[^\P{Cc}\n\t]/gu, '')
    .trimEnd();
}
