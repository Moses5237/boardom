import type { FastifyRequest } from 'fastify';
import type { Place, Role } from '../../shared/src/api.ts';
import type { Db } from './db.ts';
import { Refusal, signedIn } from './http.ts';
import type { Ctx } from './http.ts';

// Who may touch what, and the order of lists and cards.

const RANK: Record<Role, number> = { viewer: 1, editor: 2, owner: 3 };

export const notFound = () => new Refusal(404, 'not_found', 'Not found');

/** Which board each kind of thing is on. */
const BOARD_OF = {
  board: 'SELECT id AS board FROM boards WHERE id = ?',
  list: 'SELECT board_id AS board FROM lists WHERE id = ?',
  card: 'SELECT l.board_id AS board FROM cards c JOIN lists l ON l.id = c.list_id WHERE c.id = ?',
  label: 'SELECT board_id AS board FROM labels WHERE id = ?',
  comment: `SELECT l.board_id AS board FROM comments m JOIN cards c ON c.id = m.card_id
            JOIN lists l ON l.id = c.list_id WHERE m.id = ?`,
  invite: 'SELECT board_id AS board FROM invites WHERE id = ?',
  item: `SELECT l.board_id AS board FROM checklist_items i JOIN cards c ON c.id = i.card_id
         JOIN lists l ON l.id = c.list_id WHERE i.id = ?`,
};

/** The board that something is on, or null when there is no such thing. */
export function boardOf(db: Db, kind: keyof typeof BOARD_OF, id: string): string | null {
  const row = db.prepare(BOARD_OF[kind]).get(id) as { board: string } | undefined;
  return row?.board ?? null;
}

/** The one place that decides who may do what. To a stranger a board looks as if it didn't exist. */
export function roleOn(db: Db, boardId: string, userId: string): Role | null {
  const row = db.prepare('SELECT role FROM board_members WHERE board_id = ? AND user_id = ?').get(boardId, userId) as
    { role: Role } | undefined;
  return row?.role ?? null;
}

export interface Access {
  userId: string;
  boardId: string;
  role: Role;
}

/** Refuses anyone who isn't at least `least` on the board that this thing is on. */
export function access(ctx: Ctx, req: FastifyRequest, kind: keyof typeof BOARD_OF, id: string, least: Role): Access {
  const userId = signedIn(ctx, req).user.id;
  const boardId = boardOf(ctx.db, kind, id);
  const role = boardId && roleOn(ctx.db, boardId, userId);
  if (!role) throw notFound();
  if (RANK[role] < RANK[least]) {
    throw new Refusal(
      403,
      'forbidden',
      least === 'owner' ? 'Only an owner can do that' : 'You can only view this board',
    );
  }
  return { userId, boardId, role };
}

/** Room between neighbours. Putting something between two that have none left spaces them out again. */
const STEP = 65_536;

const ORDERED = {
  lists: {
    rows: 'SELECT id, position FROM lists WHERE board_id = ? AND id <> ? ORDER BY position, id',
    set: 'UPDATE lists SET position = ? WHERE id = ?',
  },
  cards: {
    rows: 'SELECT id, position FROM cards WHERE list_id = ? AND id <> ? ORDER BY position, id',
    set: 'UPDATE cards SET position = ? WHERE id = ?',
  },
  items: {
    rows: 'SELECT id, position FROM checklist_items WHERE card_id = ? AND id <> ? ORDER BY position, id',
    set: 'UPDATE checklist_items SET position = ? WHERE id = ?',
  },
};

/** A free position for `id` among the lists of a board, the cards of a list or the items of a card, and what it comes after.
 *  Call inside the transaction that uses it. */
export function placeIn(
  db: Db,
  kind: keyof typeof ORDERED,
  parentId: string,
  id: string,
  { prev, next }: Place,
): { position: number; after: string | null } {
  const rows = db.prepare(ORDERED[kind].rows).all(parentId, id) as { id: string; position: number }[];
  const indexOf = (wanted: string | null) => (wanted === null ? -1 : rows.findIndex((row) => row.id === wanted));
  const [before, behind] = [indexOf(prev), indexOf(next)];
  const at = before >= 0 ? before + 1 : behind >= 0 ? behind : rows.length;
  const after = rows[at - 1]?.id ?? null;
  const free = () => {
    const [low, high] = [rows[at - 1]?.position, rows[at]?.position];
    if (low === undefined) return high === undefined ? 0 : high - STEP;
    return high === undefined ? low + STEP : Math.floor((low + high) / 2);
  };
  if (free() === rows[at - 1]?.position) {
    const set = db.prepare(ORDERED[kind].set);
    rows.forEach((row, i) => {
      row.position = i * STEP;
      set.run(row.position, row.id);
    });
  }
  return { position: free(), after };
}

const idsOf = (rows: unknown[]) => (rows as { id: string }[]).map(({ id }) => id);

export const boardsOf = (db: Db, userId: string): string[] =>
  idsOf(db.prepare('SELECT board_id AS id FROM board_members WHERE user_id = ?').all(userId));

/** Those who see the board's name on some page: its members, and those invited who have an account. */
export const whoSee = (db: Db, boardId: string): string[] =>
  idsOf(
    db
      .prepare(
        `SELECT user_id AS id FROM board_members WHERE board_id = :board
         UNION SELECT u.id FROM invites i JOIN users u ON u.email = i.email WHERE i.board_id = :board AND i.accepted = 0`,
      )
      .all({ board: boardId }),
  );

/** Those with an account whom this person invited, to one board or to any. */
export const invitedBy = (db: Db, userId: string, boardId: string | null = null): string[] =>
  idsOf(
    db
      .prepare(
        `SELECT DISTINCT u.id FROM invites i JOIN users u ON u.email = i.email
         WHERE i.inviter_id = :by AND i.accepted = 0 AND (:board IS NULL OR i.board_id = :board)`,
      )
      .all({ by: userId, board: boardId }),
  );
