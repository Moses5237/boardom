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
  cardId?: string | null;
}

/** Leaves news for someone. It keeps the title as it was then, so nobody learns more about a board they have
 *  left. The same again takes the place of one that was not read. Call inside the transaction of what it
 *  tells about. */
export function notify(db: Db, now: number, { kind, to, by, boardId, cardId = null }: NewNotice): void {
  if (to === by) return;
  // Whoever invited an address doesn't learn the name behind it from a no.
  const actor = kind === 'declined' ? null : by;
  if (actor) {
    db.prepare(
      `DELETE FROM notices WHERE user_id = ? AND read = 0 AND kind = ? AND board_id = ? AND card_id IS ?
         AND actor_id = ?`,
    ).run(to, kind, boardId, cardId, actor);
  }
  db.prepare(
    `INSERT INTO notices (id, user_id, kind, actor_id, board_id, card_id, about, created_at)
     SELECT :id, :to, :kind, :actor, b.id, c.id, coalesce(c.title, b.title), :now
     FROM boards b LEFT JOIN cards c ON c.id = :cardId WHERE b.id = :boardId`,
  ).run({ id: randomUUID(), to, kind, actor, boardId, cardId, now });
  const about = `user_id = ? AND card_id IS ${cardId ? 'NOT NULL' : 'NULL'}`;
  db.prepare(
    `DELETE FROM notices WHERE ${about} AND id NOT IN
       (SELECT id FROM notices WHERE ${about} ORDER BY created_at DESC, rowid DESC LIMIT ?)`,
  ).run(to, to, cardId ? LIMITS.cardNotices : LIMITS.boardNotices);
}
