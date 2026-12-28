import { randomUUID } from 'node:crypto';
import type { NoticeKind } from '../../shared/src/api.ts';
import { LIMITS } from '../../shared/src/limits.ts';
import type { Db } from './db.ts';

export interface NewNotice {
  kind: NoticeKind;
  /** Who is told. Nobody is told about what they did themselves. */
  to: string;
  by: string;
  boardId: string;
  cardId?: string;
}

/** Leaves news for someone. It keeps the title as it was then, so nobody learns more about a board they have
 *  left. Call inside the transaction of what it tells about. */
export function notify(db: Db, now: number, { kind, to, by, boardId, cardId }: NewNotice): void {
  if (to === by) return;
  db.prepare(
    `INSERT INTO notices (id, user_id, kind, actor_id, board_id, card_id, about, created_at)
     SELECT :id, :to, :kind, :by, b.id, c.id, coalesce(c.title, b.title), :now
     FROM boards b LEFT JOIN cards c ON c.id = :cardId WHERE b.id = :boardId`,
  ).run({ id: randomUUID(), to, kind, by, boardId, cardId: cardId ?? null, now });
  db.prepare(
    `DELETE FROM notices WHERE user_id = ? AND id NOT IN
       (SELECT id FROM notices WHERE user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?)`,
  ).run(to, to, LIMITS.notices);
}
