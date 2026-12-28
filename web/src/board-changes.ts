import type * as api from '../../shared/src/api.ts';
import type { CardDetails, ChecklistItem, Description, Label, Place, Person } from '../../shared/src/api.ts';
import type { BoardNews, Presences } from '../../shared/src/live.ts';

/** A card, with its details once it has been opened. */
export type Card = api.Card & { details?: CardDetails };
export type List = Omit<api.List, 'cards'> & { cards: Card[] };
export type Board = Omit<api.Board, 'lists'> & { lists: List[] };

// What a change does to a board. Each gives back a new board, and leaves alone what has gone. Doing one
// twice is the same as once: a change is done again on top of a board that may have it already.

export function findCard(board: Board, id: string): { list: List; card: Card; index: number } | null {
  for (const list of board.lists) {
    const index = list.cards.findIndex((c) => c.id === id);
    const card = list.cards[index];
    if (card) return { list, card, index };
  }
  return null;
}

const mapLists = (board: Board, change: (list: List) => List): Board => ({ ...board, lists: board.lists.map(change) });

export const addList = (board: Board, list: List): Board =>
  board.lists.some((l) => l.id === list.id) ? board : { ...board, lists: [...board.lists, list] };

export const renameList = (board: Board, id: string, title: string): Board =>
  mapLists(board, (l) => (l.id === id ? { ...l, title } : l));

export const removeList = (board: Board, id: string): Board => ({
  ...board,
  lists: board.lists.filter((l) => l.id !== id),
});

export const addCard = (board: Board, listId: string, card: Card): Board =>
  findCard(board, card.id)
    ? board
    : mapLists(board, (l) => (l.id === listId ? { ...l, cards: [...l.cards, card] } : l));

const mapCards = (board: Board, change: (card: Card) => Card): Board =>
  mapLists(board, (l) => ({ ...l, cards: l.cards.map(change) }));

export const changeCard = (board: Board, id: string, change: Partial<Card>): Board =>
  mapCards(board, (c) => (c.id === id ? { ...c, ...change } : c));

export const changeDescription = (board: Board, id: string, text: Description): Board =>
  mapCards(board, (c) => (c.id === id && c.details ? { ...c, details: { ...c.details, ...text } } : c));

/** Changes a card's checklist, and what the board says about it. */
export const changeChecklist = (board: Board, id: string, change: (items: ChecklistItem[]) => ChecklistItem[]) =>
  mapCards(board, (c) => {
    if (c.id !== id || !c.details) return c;
    const checklist = change(c.details.checklist);
    const itemsDone = checklist.filter((item) => item.done).length;
    return { ...c, details: { ...c.details, checklist }, items: checklist.length, itemsDone };
  });

export const addItem = (items: ChecklistItem[], item: ChecklistItem): ChecklistItem[] =>
  items.some((i) => i.id === item.id) ? items : [...items, item];

export function moveItem(items: ChecklistItem[], id: string, place: Place): ChecklistItem[] {
  const item = items.find((i) => i.id === id);
  const others = items.filter((i) => i.id !== id);
  return item ? insert(others, item, place) : items;
}

/** Puts a label on a card, or takes it off. */
export const setLabel = (board: Board, id: string, labelId: string, on: boolean): Board =>
  mapCards(board, (c) => {
    if (c.id !== id) return c;
    const others = c.labels.filter((l) => l !== labelId);
    return { ...c, labels: on ? [...others, labelId] : others };
  });

/** Puts a member on a card, or takes them off. */
export const setAssignee = (board: Board, id: string, userId: string, on: boolean): Board =>
  mapCards(board, (c) => {
    if (c.id !== id) return c;
    const others = c.assignees.filter((a) => a !== userId);
    return { ...c, assignees: on ? [...others, userId] : others };
  });

/** Adds a label to the board, or changes it. */
export const putLabel = (board: Board, label: Label): Board => ({
  ...board,
  labels: board.labels.some((l) => l.id === label.id)
    ? board.labels.map((l) => (l.id === label.id ? label : l))
    : [...board.labels, label],
});

export const removeLabel = (board: Board, id: string): Board => ({
  ...mapCards(board, (c) => ({ ...c, labels: c.labels.filter((l) => l !== id) })),
  labels: board.labels.filter((l) => l.id !== id),
});

export const removeCard = (board: Board, id: string): Board =>
  mapLists(board, (l) => ({ ...l, cards: l.cards.filter((c) => c.id !== id) }));

interface Item {
  id: string;
}

/** By the server's rule: after `prev`, else before `next`, else last. */
function insert<T extends Item>(others: T[], item: T, { prev, next }: Place): T[] {
  const [before, behind] = [others.findIndex((o) => o.id === prev), others.findIndex((o) => o.id === next)];
  const at = before >= 0 ? before + 1 : behind >= 0 ? behind : others.length;
  return [...others.slice(0, at), item, ...others.slice(at)];
}

export function moveCard(board: Board, id: string, listId: string, place: Place): Board {
  const found = findCard(board, id);
  if (!found || !board.lists.some((l) => l.id === listId)) return board;
  return mapLists(removeCard(board, id), (l) =>
    l.id === listId ? { ...l, cards: insert(l.cards, found.card, place) } : l,
  );
}

export function moveList(board: Board, id: string, place: Place): Board {
  const list = board.lists.find((l) => l.id === id);
  return list ? { ...board, lists: insert(removeList(board, id).lists, list, place) } : board;
}

/** The place at `index`, counted among the others. */
export function placeAt(items: Item[], id: string, index: number): Place {
  const others = items.filter((item) => item.id !== id);
  return { prev: others[index - 1]?.id ?? null, next: others[index]?.id ?? null };
}

/** The same board when nobody's status is another. */
export function withPresences(board: Board, people: Presences): Board {
  const isNew = ({ id, presence }: Person) => (people[id] ?? presence) !== presence;
  if (!board.members.some(isNew)) return board;
  return { ...board, members: board.members.map((m) => ({ ...m, presence: people[m.id] ?? m.presence })) };
}

/** What someone changed, as the server tells it: how the thing is now. `open` is the card on screen. */
export function applyNews(board: Board, news: BoardNews, open: string | null = null): Board {
  if (news.kind === 'cardGone') return removeCard(board, news.id);
  if (news.kind === 'lists') {
    const cardsOf = new Map(board.lists.map((l) => [l.id, l.cards]));
    return { ...board, lists: news.lists.map((l) => ({ ...l, cards: cardsOf.get(l.id) ?? [] })) };
  }
  if (news.kind === 'head') {
    const { title, role, members, labels } = news;
    const [people, colours] = [new Set(members.map((m) => m.id)), new Set(labels.map((l) => l.id))];
    // What is gone from the board is gone from its cards.
    const cards = mapCards(board, (c) => ({
      ...c,
      labels: c.labels.filter((l) => colours.has(l)),
      assignees: c.assignees.filter((a) => people.has(a)),
    }));
    return { ...cards, title, role, members, labels };
  }
  const { card, listId, after } = news;
  const old = findCard(board, card.id)?.card;
  // Old details must not be shown when it is opened later. While it is open they stay until the new ones are
  // read: without them its fields would go, with what is being typed there.
  const whole = old?.details && (!news.details || card.id === open) ? { ...card, details: old.details } : card;
  return mapLists(removeCard(board, card.id), (l) => {
    if (l.id !== listId) return l;
    const at = l.cards.findIndex((c) => c.id === after) + 1;
    return { ...l, cards: l.cards.toSpliced(after === null || at > 0 ? at : l.cards.length, 0, whole) };
  });
}
