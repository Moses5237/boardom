import type { FastifyInstance } from 'fastify';
import type { Comment, CommentList, CommentRequest, NoticeList } from '../../../shared/src/api.ts';
import { LIMITS } from '../../../shared/src/limits.ts';
import { access, roleOn } from '../boards.ts';
import type { Db } from '../db.ts';
import { tx } from '../db.ts';
import { Refusal, signedIn } from '../http.ts';
import type { Ctx } from '../http.ts';
import { notify } from '../notices.ts';
import { canBeSeen, manyLines } from '../text.ts';
import { byId, countersOn, done, full, object, params, taken, uuid } from './common.ts';
import type { ById } from './common.ts';

// Who is on a card, what they say there, and the news that people get about it.

const PAGE = 50;
const text = { type: 'string', maxLength: LIMITS.comment };
const onCard = { schema: { params: object({ id: uuid, userId: uuid }) } };

interface OnCard {
  Params: { id: string; userId: string };
}

const COMMENTS = `SELECT c.id, c.text, c.created_at AS at, c.edited, u.id AS byId, u.name AS byName
  FROM comments c LEFT JOIN users u ON u.id = c.user_id`;

interface CommentRow {
  id: string;
  text: string;
  at: number;
  edited: number;
  byId: string | null;
  byName: string | null;
}

const shown = ({ byId, byName, edited, ...row }: CommentRow): Comment => ({
  ...row,
  edited: edited === 1,
  by: byId === null ? null : { id: byId, name: byName ?? '' },
});

function readText(raw: string): string {
  const clean = manyLines(raw);
  if (!canBeSeen(clean)) throw new Refusal(400, 'bad_text', 'Write a comment');
  return clean;
}

const assignees = (db: Db, cardId: string) =>
  (db.prepare('SELECT user_id AS id FROM card_assignees WHERE card_id = ?').all(cardId) as { id: string }[]).map(
    ({ id }) => id,
  );

export function commentRoutes(app: FastifyInstance, ctx: Ctx): void {
  const { db, live } = ctx;
  const { count, limitCreates } = countersOn(ctx);

  app.put<OnCard>('/api/cards/:id/assignees/:userId', onCard, (req, reply) => {
    const { id, userId } = req.params;
    const { boardId, userId: by } = access(ctx, req, 'card', id, 'editor');
    const isNew = tx(db, () => {
      if (!roleOn(db, boardId, userId)) throw new Refusal(404, 'member_gone', 'That person isn’t on this board');
      const on = assignees(db, id);
      // The same request may come twice.
      if (on.includes(userId)) return false;
      if (on.length >= LIMITS.assignees) throw full('A card', LIMITS.assignees, 'people');
      limitCreates(by);
      db.prepare('INSERT INTO card_assignees (card_id, user_id) VALUES (?, ?)').run(id, userId);
      notify(db, ctx.now(), { kind: 'assigned', to: userId, by, boardId, cardId: id });
      return true;
    });
    if (isNew) {
      live.tell(reply, boardId, { card: id });
      live.tellPeople([userId]);
    } else live.already(reply, boardId);
    return done(reply);
  });

  app.delete<OnCard>('/api/cards/:id/assignees/:userId', onCard, (req, reply) => {
    const { id, userId } = req.params;
    const { boardId } = access(ctx, req, 'card', id, 'editor');
    db.prepare('DELETE FROM card_assignees WHERE card_id = ? AND user_id = ?').run(id, userId);
    live.tell(reply, boardId, { card: id });
    return done(reply);
  });

  // Older than one comment, told by its time and id: it may have been deleted since.
  app.get<ById & { Querystring: { at?: string; before?: string } }>(
    '/api/cards/:id/comments',
    {
      schema: {
        params,
        querystring: object({ at: { type: 'string', pattern: '^[0-9]{1,15}$' }, before: uuid }, []),
      },
    },
    (req): CommentList => {
      const { id } = req.params;
      access(ctx, req, 'card', id, 'viewer');
      const { at = null, before = '' } = req.query;
      // One more than is shown says whether there are older ones.
      const rows = db
        .prepare(
          `${COMMENTS} WHERE c.card_id = :id AND (:at IS NULL OR (c.created_at, c.id) < (:at, :before))
           ORDER BY c.created_at DESC, c.id DESC LIMIT :most`,
        )
        .all({ id, at: at === null ? null : Number(at), before, most: PAGE + 1 }) as unknown as CommentRow[];
      return { comments: rows.slice(0, PAGE).reverse().map(shown), more: rows.length > PAGE };
    },
  );

  const readComment = (id: string) => shown(db.prepare(`${COMMENTS} WHERE c.id = ?`).get(id) as unknown as CommentRow);

  app.post<ById & { Body: CommentRequest }>(
    '/api/cards/:id/comments',
    { schema: { params, body: object({ id: uuid, text }) } },
    (req, reply): Comment => {
      const cardId = req.params.id;
      const { boardId, userId } = access(ctx, req, 'card', cardId, 'editor');
      const { id } = req.body;
      const wanted = readText(req.body.text);
      const isNew = tx(db, () => {
        const old = db.prepare('SELECT card_id AS card, user_id AS by FROM comments WHERE id = ?').get(id) as
          { card: string; by: string | null } | undefined;
        if (old) {
          if (old.card !== cardId || old.by !== userId) throw taken();
          return false;
        }
        if (count('SELECT count(*) AS n FROM comments WHERE card_id = ?', cardId) >= LIMITS.comments) {
          throw full('A card', LIMITS.comments, 'comments');
        }
        checkRoom(boardId, wanted);
        limitCreates(userId);
        db.prepare('INSERT INTO comments (id, card_id, user_id, text, created_at) VALUES (?, ?, ?, ?, ?)').run(
          id,
          cardId,
          userId,
          wanted,
          ctx.now(),
        );
        for (const to of assignees(db, cardId)) {
          notify(db, ctx.now(), { kind: 'comment', to, by: userId, boardId, cardId });
        }
        return true;
      });
      const comment = readComment(id);
      if (isNew) {
        live.tell(reply, boardId, { card: cardId, comment });
        live.tellPeople(assignees(db, cardId).filter((to) => to !== userId));
        reply.code(201);
      }
      return comment;
    },
  );

  /** Making one shorter is always fine. Counted by the database, which takes an emoji for one. */
  function checkRoom(boardId: string, wanted: string, old = ''): void {
    const length = (t: string) => count('SELECT length(?) AS n', t);
    const more = length(wanted) - length(old);
    const all = `SELECT coalesce(sum(length(m.text)), 0) AS n FROM comments m
                 JOIN cards c ON c.id = m.card_id JOIN lists l ON l.id = c.list_id WHERE l.board_id = ?`;
    if (more > 0 && count(all, boardId) + more > LIMITS.boardComments) {
      throw full('The comments on a board', LIMITS.boardComments, 'characters');
    }
  }

  const authorOf = (id: string) =>
    (db.prepare('SELECT user_id AS by FROM comments WHERE id = ?').get(id) as { by: string | null }).by;
  const cardOf = (id: string) =>
    (db.prepare('SELECT card_id AS card FROM comments WHERE id = ?').get(id) as { card: string }).card;
  const notYours = () => new Refusal(403, 'forbidden', 'You can’t change that comment');

  app.patch<ById & { Body: { text: string } }>(
    '/api/comments/:id',
    { schema: { params, body: object({ text }) } },
    (req, reply) => {
      const { id } = req.params;
      const { boardId, userId } = access(ctx, req, 'comment', id, 'editor');
      if (authorOf(id) !== userId) throw notYours();
      const wanted = readText(req.body.text);
      const isNew = tx(db, () => {
        const { text: old } = readComment(id);
        if (old === wanted) return false;
        limitCreates(userId);
        checkRoom(boardId, wanted, old);
        db.prepare('UPDATE comments SET text = ?, edited = 1 WHERE id = ?').run(wanted, id);
        return true;
      });
      if (isNew) live.tell(reply, boardId, { card: cardOf(id), comment: readComment(id) });
      return done(reply);
    },
  );

  app.delete<ById>('/api/comments/:id', byId, (req, reply) => {
    const { id } = req.params;
    const { boardId, userId, role } = access(ctx, req, 'comment', id, 'editor');
    if (role !== 'owner' && authorOf(id) !== userId) throw notYours();
    const card = cardOf(id);
    db.prepare('DELETE FROM comments WHERE id = ?').run(id);
    live.tell(reply, boardId, { card, commentGone: id });
    return done(reply);
  });

  app.get('/api/notifications', (req): NoticeList => {
    const { id } = signedIn(ctx, req).user;
    const rows = db
      .prepare(
        `SELECT n.id, n.kind, u.name AS by, n.board_id AS boardId, n.card_id AS cardId, n.about,
           n.created_at AS at, n.read
         FROM notices n LEFT JOIN users u ON u.id = n.actor_id
         WHERE n.user_id = ? ORDER BY n.created_at DESC, n.rowid DESC`,
      )
      .all(id) as unknown as (Omit<NoticeList['notices'][number], 'read'> & { read: number })[];
    return { notices: rows.map((row) => ({ ...row, read: row.read === 1 })) };
  });

  /** Up to the time of the newest one that was seen: what came since stays new. Not by its id: newer news may
   *  have taken its place. */
  app.post<{ Body: { upTo: number } }>(
    '/api/notifications/read',
    { schema: { body: object({ upTo: { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER } }) } },
    (req, reply) => {
      const { id } = signedIn(ctx, req).user;
      db.prepare('UPDATE notices SET read = 1 WHERE user_id = ? AND read = 0 AND created_at <= ?').run(
        id,
        req.body.upTo,
      );
      // Their other tabs and devices.
      live.tellPeople([id]);
      return done(reply);
    },
  );
}
