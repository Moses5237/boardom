import type { Status } from '../../shared/src/api.ts';
import type { Board, Card, List } from './board-changes.ts';

/** Which cards of a board to show. Empty means any. */
export interface Filter {
  text: string;
  status: Status | '';
  label: string;
  person: string;
}

export const NO_FILTER: Filter = { text: '', status: '', label: '', person: '' };

/** Accents, and the points of Hebrew and Arabic. Not every mark: in Hindi they are vowels. */
const MARKS = /[\u0300-\u036f\u0591-\u05bd\u05bf\u05c1\u05c2\u05c4\u05c5\u05c7\u064b-\u065f\u0670]/g;

/** Small letters without those, so that either way of writing is found. */
const plain = (text: string) => text.normalize('NFKD').replace(MARKS, '').toLowerCase();

/** Without a label or person that has gone from the board: nobody could take that choice back. */
export function stillThere(filter: Filter, { labels, members }: Board): Filter {
  return {
    ...filter,
    label: labels.some((l) => l.id === filter.label) ? filter.label : '',
    person: members.some((m) => m.id === filter.person) ? filter.person : '',
  };
}

export const isOn = ({ text, status, label, person }: Filter) => Boolean(text.trim() || status || label || person);

/** Tells of a card whether it is shown. Every word must be in the title, in any order. */
export function matching({ text, status, label, person }: Filter): (card: Card) => boolean {
  const words = plain(text).split(/\s+/).filter(Boolean);
  return (card) => {
    if ((status && card.status !== status) || (label && !card.labels.includes(label))) return false;
    if (person && !card.assignees.includes(person)) return false;
    const title = words.length ? plain(card.title) : '';
    return words.every((word) => title.includes(word));
  };
}

/** Where in its list a dropped card goes, counting the cards that are not shown: before the shown card `before`,
 *  or at the end. Null when it was dropped where it is. */
export function dropIndex(
  { cards }: List,
  isShown: (card: Card) => boolean,
  cardId: string,
  before: string | null,
): number | null {
  const at = cards.findIndex((c) => c.id === cardId);
  // Cards between it and the next one shown are not on the page, so it seems not to have moved.
  if (at >= 0 && (cards.slice(at + 1).find(isShown)?.id ?? null) === before) return null;
  const others = cards.filter((c) => c.id !== cardId);
  const index = others.findIndex((c) => c.id === before);
  return index < 0 ? others.length : index;
}
