import type { Board, Card } from '../src/board-changes.ts';

export const aCard = (id: string): Card => ({
  id,
  title: id,
  status: 'waiting',
  due: null,
  labels: [],
  assignees: [],
  comments: 0,
  itemsDone: 0,
  items: 0,
  details: { description: '', revision: 0, checklist: [] },
});

/** Two lists, the first with cards a, b and c. */
export const aBoard = (): Board => ({
  id: 'board',
  title: 'Home',
  role: 'owner',
  labels: [],
  members: [],
  seq: 1,
  lists: [
    { id: 'todo', title: 'todo', cards: ['a', 'b', 'c'].map(aCard) },
    { id: 'done', title: 'done', cards: [] },
  ],
});

/** The board as text: "todo: a b | done: c". */
export const look = (board: Board | null) =>
  board?.lists.map((l) => [`${l.title}:`, ...l.cards.map((c) => c.id)].join(' ')).join(' | ');
