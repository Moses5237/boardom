const TINTS = 8;

/** The colour of a board or list, worked out from its id so it is the same everywhere. */
export function tintOf(id: string): string {
  let sum = 0;
  for (const letter of id) sum = (sum * 31 + letter.charCodeAt(0)) % 9973;
  return `tint-${sum % TINTS}`;
}
