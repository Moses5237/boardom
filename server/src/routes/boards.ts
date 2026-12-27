import type { FastifyInstance, FastifyReply } from 'fastify';
import type {
  Board,
  BoardList,
  BoardSummary,
  Card,
  CardChange,
  CardMove,
  CreateRequest,
  List,
  Moved,
  Place,
  RenameRequest,
  Status,
} from '../../../shared/src/api.ts';
import { LIMITS } from '../../../shared/src/limits.ts';
import { access, boardOf, placeIn, roleOn } from '../boards.ts';
import { tx } from '../db.ts';
import { refuseFor, Refusal, signedIn } from '../http.ts';
import type { Ctx } from '../http.ts';
import { HOUR, overLimit } from '../limits.ts';
import type { Limit } from '../limits.ts';
import { oneLine } from '../text.ts';

/** Per person. Far above what anyone does by hand; it bounds what one account can store. */
const CREATES: Limit = { scope: 'creates', max: 2000, windowMs: HOUR };

/** One spelling only, so the same id can't be written two ways. */
const uuid = { type: 'string', pattern: '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' };
const title = { type: 'string', maxLength: LIMITS.title };
const status = { type: 'string', enum: ['waiting', 'working', 'done'] satisfies Status[] };
const neighbour = { type: ['string', 'null'], maxLength: 36 };

const params = { type: 'object', properties: { id: uuid }, required: ['id'] };
const object = (properties: Record<string, object>, required = Object.keys(properties)) => ({
  type: 'object',
  properties,
  required,
});
const byId = { schema: { params } };
const create = object({ id: uuid, title });
const rename = { schema: { params, body: object({ title }) } };
const place = { prev: neighbour, next: neighbour };

interface ById {
  Params: { id: string };
}

function readTitle(raw: string): string {
  const clean = oneLine(raw);
  if (!clean) throw new Refusal(400, 'bad_title', 'Enter a title.');
  return clean;
}

const full = (what: string, max: number, of: string) =>
  new Refusal(409, 'full', `${what} can hold ${max} ${of} at most.`);
/** The id belongs to something else. A browser that makes its ids at random never gets here. */
const taken = () => new Refusal(409, 'id_taken', 'That could not be added. Try again.');

export function boardRoutes(app: FastifyInstance, ctx: Ctx): void {
  const { db } = ctx;
  const count = (sql: string, id: string) => (db.prepare(sql).get(id) as { n: number }).n;

  /** Only for what is really made: sending again what was saved is never refused. A refusal rolls back,
   *  its own count too, so the count stays at the limit. */
  function limitCreates(userId: string): void {
    refuseFor(overLimit(db, ctx.config.secret, CREATES, userId, ctx.now()), 'That was a lot in one hour.');
  }

  app.get('/api/boards', (req): BoardList => {
    const boards = db
      .prepare(
        `SELECT b.id, b.title, m.role FROM board_members m JOIN boards b ON b.id = m.board_id
         WHERE m.user_id = ? ORDER BY b.created_at, b.id`,
      )
      .all(signedIn(ctx, req).user.id) as unknown as BoardSummary[];
    return { boards };
  });

  app.post<{ Body: CreateRequest }>('/api/boards', { schema: { body: create } }, (req, reply): BoardSummary => {
    const userId = signedIn(ctx, req).user.id;
    const { id } = req.body;
    const wanted = readTitle(req.body.title);
    return tx(db, () => {
      const old = db.prepare('SELECT title FROM boards WHERE id = ?').get(id) as { title: string } | undefined;
      if (old) {
        const role = roleOn(db, id, userId);
        if (!role) throw taken();
        return { id, title: old.title, role };
      }
      if (count('SELECT count(*) AS n FROM board_members WHERE user_id = ?', userId) >= LIMITS.boards) {
        throw full('An account', LIMITS.boards, 'boards');
      }
      limitCreates(userId);
      db.prepare('INSERT INTO boards (id, title, created_at) VALUES (?, ?, ?)').run(id, wanted, ctx.now());
      db.prepare("INSERT INTO board_members (board_id, user_id, role) VALUES (?, ?, 'owner')").run(id, userId);
      reply.code(201);
      return { id, title: wanted, role: 'owner' };
    });
  });

  app.get<ById>('/api/boards/:id', byId, (req): Board => {
    const { boardId, role } = access(ctx, req, 'board', req.params.id, 'viewer');
    const board = db.prepare('SELECT id, title FROM boards WHERE id = ?').get(boardId) as { id: string; title: string };
    const lists = db.prepare('SELECT id, title FROM lists WHERE board_id = ? ORDER BY position, id').all(boardId);
    const cards = db
      .prepare(
        `SELECT c.list_id AS listId, c.id, c.title, c.status FROM cards c JOIN lists l ON l.id = c.list_id
         WHERE l.board_id = ? ORDER BY c.position, c.id`,
      )
      .all(boardId) as unknown as (Card & { listId: string })[];
    const inList = new Map<string, Card[]>();
    for (const { listId, ...card } of cards) {
      const found = inList.get(listId);
      if (found) found.push(card);
      else inList.set(listId, [card]);
    }
    return {
      ...board,
      role,
      lists: (lists as unknown as { id: string; title: string }[]).map((l) => ({
        ...l,
        cards: inList.get(l.id) ?? [],
      })),
    };
  });

  app.patch<ById & { Body: RenameRequest }>('/api/boards/:id', rename, (req, reply) => {
    const { boardId } = access(ctx, req, 'board', req.params.id, 'owner');
    db.prepare('UPDATE boards SET title = ? WHERE id = ?').run(readTitle(req.body.title), boardId);
    return done(reply);
  });

  app.delete<ById>('/api/boards/:id', byId, (req, reply) => {
    const { boardId } = access(ctx, req, 'board', req.params.id, 'owner');
    db.prepare('DELETE FROM boards WHERE id = ?').run(boardId);
    return done(reply);
  });

  app.post<ById & { Body: CreateRequest }>(
    '/api/boards/:id/lists',
    { schema: { params, body: create } },
    (req, reply): List => {
      const { boardId, userId } = access(ctx, req, 'board', req.params.id, 'editor');
      const { id } = req.body;
      const wanted = readTitle(req.body.title);
      return tx(db, () => {
        const at = boardOf(db, 'list', id);
        if (at !== null) {
          if (at !== boardId) throw taken();
          return readList(id);
        }
        if (count('SELECT count(*) AS n FROM lists WHERE board_id = ?', boardId) >= LIMITS.lists) {
          throw full('A board', LIMITS.lists, 'lists');
        }
        const { position } = placeIn(db, 'lists', boardId, id, { prev: null, next: null });
        limitCreates(userId);
        db.prepare('INSERT INTO lists (id, board_id, title, position) VALUES (?, ?, ?, ?)').run(
          id,
          boardId,
          wanted,
          position,
        );
        reply.code(201);
        return { id, title: wanted, cards: [] };
      });
    },
  );

  function readList(id: string): List {
    const list = db.prepare('SELECT id, title FROM lists WHERE id = ?').get(id) as { id: string; title: string };
    const cards = db.prepare('SELECT id, title, status FROM cards WHERE list_id = ? ORDER BY position, id').all(id);
    return { ...list, cards: cards as unknown as Card[] };
  }

  app.patch<ById & { Body: RenameRequest }>('/api/lists/:id', rename, (req, reply) => {
    access(ctx, req, 'list', req.params.id, 'editor');
    db.prepare('UPDATE lists SET title = ? WHERE id = ?').run(readTitle(req.body.title), req.params.id);
    return done(reply);
  });

  app.delete<ById>('/api/lists/:id', byId, (req, reply) => {
    access(ctx, req, 'list', req.params.id, 'editor');
    db.prepare('DELETE FROM lists WHERE id = ?').run(req.params.id);
    return done(reply);
  });

  app.post<ById & { Body: Place }>('/api/lists/:id/move', { schema: { params, body: object(place) } }, (req): Moved => {
    const { boardId } = access(ctx, req, 'list', req.params.id, 'editor');
    return tx(db, () => {
      const { position, after } = placeIn(db, 'lists', boardId, req.params.id, req.body);
      db.prepare('UPDATE lists SET position = ? WHERE id = ?').run(position, req.params.id);
      return { after };
    });
  });

  app.post<ById & { Body: CreateRequest }>(
    '/api/lists/:id/cards',
    { schema: { params, body: create } },
    (req, reply): Card => {
      const listId = req.params.id;
      const { boardId, userId } = access(ctx, req, 'list', listId, 'editor');
      const { id } = req.body;
      const wanted = readTitle(req.body.title);
      return tx(db, () => {
        const at = boardOf(db, 'card', id);
        if (at !== null) {
          if (at !== boardId) throw taken();
          return db.prepare('SELECT id, title, status FROM cards WHERE id = ?').get(id) as unknown as Card;
        }
        const onBoard = 'SELECT count(*) AS n FROM cards c JOIN lists l ON l.id = c.list_id WHERE l.board_id = ?';
        if (count(onBoard, boardId) >= LIMITS.boardCards) throw full('A board', LIMITS.boardCards, 'cards');
        refuseFullList(listId);
        const { position } = placeIn(db, 'cards', listId, id, { prev: null, next: null });
        limitCreates(userId);
        db.prepare('INSERT INTO cards (id, list_id, title, position, created_at) VALUES (?, ?, ?, ?, ?)').run(
          id,
          listId,
          wanted,
          position,
          ctx.now(),
        );
        reply.code(201);
        return { id, title: wanted, status: 'waiting' };
      });
    },
  );

  function refuseFullList(listId: string): void {
    if (count('SELECT count(*) AS n FROM cards WHERE list_id = ?', listId) >= LIMITS.cards) {
      throw full('A list', LIMITS.cards, 'cards');
    }
  }

  app.patch<ById & { Body: CardChange }>(
    '/api/cards/:id',
    { schema: { params, body: object({ title, status }, []) } },
    (req, reply) => {
      access(ctx, req, 'card', req.params.id, 'editor');
      const wanted = req.body.title === undefined ? null : readTitle(req.body.title);
      db.prepare('UPDATE cards SET title = coalesce(?, title), status = coalesce(?, status) WHERE id = ?').run(
        wanted,
        req.body.status ?? null,
        req.params.id,
      );
      return done(reply);
    },
  );

  app.delete<ById>('/api/cards/:id', byId, (req, reply) => {
    access(ctx, req, 'card', req.params.id, 'editor');
    db.prepare('DELETE FROM cards WHERE id = ?').run(req.params.id);
    return done(reply);
  });

  app.post<ById & { Body: CardMove }>(
    '/api/cards/:id/move',
    { schema: { params, body: object({ listId: uuid, ...place }) } },
    (req): Moved => {
      const { id } = req.params;
      const { boardId } = access(ctx, req, 'card', id, 'editor');
      const { listId } = req.body;
      // Only within its board: moving to another would need a role there as well.
      if (boardOf(db, 'list', listId) !== boardId) throw new Refusal(404, 'list_gone', 'That list is gone.');
      return tx(db, () => {
        const { list_id: from } = db.prepare('SELECT list_id FROM cards WHERE id = ?').get(id) as { list_id: string };
        if (from !== listId) refuseFullList(listId);
        const { position, after } = placeIn(db, 'cards', listId, id, req.body);
        db.prepare('UPDATE cards SET list_id = ?, position = ? WHERE id = ?').run(listId, position, id);
        return { after };
      });
    },
  );
}

const done = (reply: FastifyReply) => reply.code(204).send();
