import type { FastifyInstance } from 'fastify';
import type {
  Board,
  BoardList,
  BoardSummary,
  Card,
  CardChange,
  CardMove,
  CreateRequest,
  Label,
  List,
  Moved,
  Place,
  RenameRequest,
  Status,
} from '../../../shared/src/api.ts';
import { LIMITS } from '../../../shared/src/limits.ts';
import { access, boardOf, placeIn, roleOn } from '../boards.ts';
import { tx } from '../db.ts';
import { Refusal, signedIn } from '../http.ts';
import type { Ctx } from '../http.ts';
import {
  byId,
  countersOn,
  create,
  done,
  full,
  object,
  params,
  place,
  readTitle,
  rename,
  taken,
  title,
  uuid,
} from './common.ts';
import type { ById } from './common.ts';

const status = { type: 'string', enum: ['waiting', 'working', 'done'] satisfies Status[] };
const due = { type: ['string', 'null'], format: 'date', maxLength: 10 };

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

/** A card without the list it was read with. */
function alone(row: Card & { listId?: string }): Card {
  const card = { ...row };
  delete card.listId;
  return card;
}

export function boardRoutes(app: FastifyInstance, ctx: Ctx): void {
  const { db } = ctx;
  const { count, limitCreates } = countersOn(ctx);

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
    const cards = readCards('JOIN lists l ON l.id = c.list_id WHERE l.board_id = ?', boardId);
    const inList = new Map<string, Card[]>();
    for (const { listId, ...card } of cards) {
      const found = inList.get(listId);
      if (found) found.push(card);
      else inList.set(listId, [card]);
    }
    const members = db.prepare(
      `SELECT u.id, u.name FROM board_members m JOIN users u ON u.id = m.user_id
       WHERE m.board_id = ? ORDER BY u.name COLLATE NOCASE, u.id`,
    );
    const labels = db.prepare('SELECT id, name, colour FROM labels WHERE board_id = ? ORDER BY created_at, id');
    return {
      ...board,
      role,
      members: members.all(boardId) as unknown as Board['members'],
      labels: labels.all(boardId) as unknown as Label[],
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

  function readCards(which: string, id: string): (Card & { listId: string })[] {
    const rows = db.prepare(`${CARDS} ${which} ORDER BY c.position, c.id`).all(id) as unknown as CardRow[];
    return rows.map((row) => ({
      ...row,
      labels: JSON.parse(row.labels) as string[],
      assignees: JSON.parse(row.assignees) as string[],
    }));
  }

  function readList(id: string): List {
    const list = db.prepare('SELECT id, title FROM lists WHERE id = ?').get(id) as { id: string; title: string };
    const cards = readCards('WHERE c.list_id = ?', id).map(alone);
    return { ...list, cards };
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
          const [old] = readCards('WHERE c.id = ?', id);
          if (!old) throw taken();
          return alone(old);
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
        return {
          id,
          title: wanted,
          status: 'waiting',
          due: null,
          labels: [],
          assignees: [],
          comments: 0,
          itemsDone: 0,
          items: 0,
        };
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
    { schema: { params, body: object({ title, status, due }, []) } },
    (req, reply) => {
      access(ctx, req, 'card', req.params.id, 'editor');
      const wanted = req.body.title === undefined ? null : readTitle(req.body.title);
      const { status: newStatus = null, due: newDue } = req.body;
      db.prepare(
        `UPDATE cards SET title = coalesce(:title, title), status = coalesce(:status, status),
           due = CASE WHEN :setDue THEN :due ELSE due END WHERE id = :id`,
      ).run({
        title: wanted,
        status: newStatus,
        setDue: newDue === undefined ? 0 : 1,
        due: newDue ?? null,
        id: req.params.id,
      });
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
      if (boardOf(db, 'list', listId) !== boardId) throw new Refusal(404, 'list_gone', 'That list was deleted');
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
