import type { Board, Card, Label, Presence } from '../../shared/src/api.ts';
import type { Presences } from '../../shared/src/live.ts';
import type { Db } from './db.ts';

// What a board looks like to the web app, whole or in parts.

interface CardRow extends Omit<Card, 'labels' | 'assignees'> {
  listId: string;
  labels: string;
  assignees: string;
}

const CARDS = `SELECT c.list_id AS listId, c.id, c.title, c.status, c.due,
    (SELECT json_group_array(label_id) FROM card_labels WHERE card_id = c.id) AS labels,
    (SELECT json_group_array(user_id) FROM card_assignees WHERE card_id = c.id) AS assignees,
    (SELECT count(*) FROM comments WHERE card_id = c.id) AS comments,
    (SELECT count(*) FROM checklist_items WHERE card_id = c.id AND done = 1) AS itemsDone,
    (SELECT count(*) FROM checklist_items WHERE card_id = c.id) AS items
  FROM cards c`;

export function readCards(db: Db, which: string, id: string): { listId: string; card: Card }[] {
  const rows = db.prepare(`${CARDS} ${which} ORDER BY c.position, c.id`).all(id) as unknown as CardRow[];
  return rows.map(({ listId, ...row }) => ({
    listId,
    card: {
      ...row,
      labels: JSON.parse(row.labels) as string[],
      assignees: JSON.parse(row.assignees) as string[],
    },
  }));
}

/** A card with where it is, or null when it is gone. */
export function readPlacedCard(db: Db, id: string): { card: Card; listId: string; after: string | null } | null {
  const [found] = readCards(db, 'WHERE c.id = ?', id);
  if (!found) return null;
  const before = db
    .prepare(
      `SELECT o.id FROM cards c JOIN cards o ON o.list_id = c.list_id AND (o.position, o.id) < (c.position, c.id)
       WHERE c.id = ? ORDER BY o.position DESC, o.id DESC LIMIT 1`,
    )
    .get(id) as { id: string } | undefined;
  return { ...found, after: before?.id ?? null };
}

/** What people see of someone, from `users u`. */
export const PERSON = 'u.id, u.name, u.presence, (SELECT id FROM pictures WHERE user_id = u.id) AS picture';

/** Whether someone has Boardom open. */
export type IsHere = (userId: string) => boolean;

/** With the status that others see: nobody is online or busy with Boardom closed. */
export const asSeen =
  (isHere: IsHere) =>
  <T extends { id: string; presence: Presence }>(person: T): T =>
    isHere(person.id) ? person : { ...person, presence: 'away' };

/** The status others see of everyone on a board. */
export function readPresences(db: Db, boardId: string, isHere: IsHere): Presences {
  const all = db
    .prepare('SELECT u.id, u.presence FROM board_members m JOIN users u ON u.id = m.user_id WHERE m.board_id = ?')
    .all(boardId) as { id: string; presence: Presence }[];
  return Object.fromEntries(all.map(asSeen(isHere)).map(({ id, presence }) => [id, presence]));
}

/** All of a board but its lists and what the person asking may do. */
export function readHead(db: Db, boardId: string, isHere: IsHere): Pick<Board, 'title' | 'members' | 'labels'> {
  const { title } = db.prepare('SELECT title FROM boards WHERE id = ?').get(boardId) as { title: string };
  const members = db.prepare(
    `SELECT ${PERSON} FROM board_members m JOIN users u ON u.id = m.user_id
     WHERE m.board_id = ? ORDER BY u.name COLLATE NOCASE, u.id`,
  );
  const labels = db.prepare('SELECT id, name, colour FROM labels WHERE board_id = ? ORDER BY created_at, id');
  return {
    title,
    members: (members.all(boardId) as unknown as Board['members']).map(asSeen(isHere)),
    labels: labels.all(boardId) as unknown as Label[],
  };
}

export const readLists = (db: Db, boardId: string) =>
  db.prepare('SELECT id, title FROM lists WHERE board_id = ? ORDER BY position, id').all(boardId) as unknown as {
    id: string;
    title: string;
  }[];
