import type { FastifyInstance } from 'fastify';
import { COLOURS } from '../../../shared/src/api.ts';
import type {
  CardDetails,
  ChecklistItem,
  CreateRequest,
  Description,
  ItemChange,
  Label,
  LabelRequest,
  Moved,
  Place,
} from '../../../shared/src/api.ts';
import { LIMITS } from '../../../shared/src/limits.ts';
import { access, boardOf, placeIn } from '../boards.ts';
import { tx } from '../db.ts';
import { refuseFor, Refusal } from '../http.ts';
import type { Ctx } from '../http.ts';
import { HOUR, overLimit } from '../limits.ts';
import type { Limit } from '../limits.ts';
import { manyLines, oneLine } from '../text.ts';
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
  taken,
  title,
  uuid,
} from './common.ts';
import type { ById } from './common.ts';

// What is on a card: its description, labels and checklist.

/** Per person. Descriptions are the largest thing one can store. */
const DESCRIPTIONS: Limit = { scope: 'descriptions', max: 600, windowMs: HOUR };
/** 20,000 characters as a browser sends them, at most four bytes each, and what goes around them. */
const DESCRIPTION_BYTES = 128 * 1024;

const label = {
  name: { type: 'string', maxLength: LIMITS.labelName },
  colour: { type: 'string', enum: COLOURS },
};
const onCard = { schema: { params: object({ id: uuid, labelId: uuid }) } };

interface OnCard {
  Params: { id: string; labelId: string };
}

function readName(raw: string): string {
  const clean = oneLine(raw);
  if (!clean) throw new Refusal(400, 'bad_name', 'Enter a name');
  return clean;
}

export function cardRoutes(app: FastifyInstance, ctx: Ctx): void {
  const { db, live } = ctx;
  const { count, limitCreates } = countersOn(ctx);

  app.get<ById>('/api/cards/:id', byId, (req): CardDetails => {
    access(ctx, req, 'card', req.params.id, 'viewer');
    const card = db.prepare('SELECT description, revision FROM cards WHERE id = ?').get(req.params.id);
    const items = db
      .prepare('SELECT id, title, done FROM checklist_items WHERE card_id = ? ORDER BY position, id')
      .all(req.params.id) as { id: string; title: string; done: number }[];
    return {
      ...(card as unknown as Description),
      checklist: items.map((item) => ({ ...item, done: item.done === 1 })),
    };
  });

  app.put<ById & { Body: Description }>(
    '/api/cards/:id/description',
    {
      bodyLimit: DESCRIPTION_BYTES,
      schema: {
        params,
        body: object({
          description: { type: 'string', maxLength: LIMITS.description },
          revision: { type: 'integer', minimum: 0 },
        }),
      },
    },
    (req, reply): Description => {
      const { boardId, userId } = access(ctx, req, 'card', req.params.id, 'editor');
      const wanted = manyLines(req.body.description);
      const kept = tx(db, () => {
        const now = db
          .prepare('SELECT description, revision FROM cards WHERE id = ?')
          .get(req.params.id) as unknown as Description;
        // Also when the answer to an earlier try was lost.
        if (now.description === wanted) return { ...now, same: true };
        if (now.revision !== req.body.revision) {
          throw new Refusal(409, 'conflict', 'Someone else changed the description');
        }
        refuseFor(overLimit(db, ctx.config.secret, DESCRIPTIONS, userId, ctx.now()), 'Too many changes.');
        const text = `SELECT coalesce(sum(length(c.description)), 0) AS n FROM cards c
                      JOIN lists l ON l.id = c.list_id WHERE l.board_id = ?`;
        // Making it shorter is always fine.
        // Counted by the database too, which takes an emoji for one.
        const length = (t: string) => count('SELECT length(?) AS n', t);
        const more = length(wanted) - length(now.description);
        if (more > 0 && count(text, boardId) + more > LIMITS.boardText) {
          throw full('The descriptions on a board', LIMITS.boardText, 'characters');
        }
        const revision = now.revision + 1;
        db.prepare('UPDATE cards SET description = ?, revision = ? WHERE id = ?').run(wanted, revision, req.params.id);
        return { description: wanted, revision, same: false };
      });
      if (!kept.same) live.tell(reply, boardId, { card: req.params.id, details: true });
      return { description: kept.description, revision: kept.revision };
    },
  );

  app.post<ById & { Body: LabelRequest }>(
    '/api/boards/:id/labels',
    { schema: { params, body: object({ id: uuid, ...label }) } },
    (req, reply): Label => {
      const { boardId, userId } = access(ctx, req, 'board', req.params.id, 'editor');
      const { id, colour } = req.body;
      const name = readName(req.body.name);
      const made = tx(db, () => {
        const at = boardOf(db, 'label', id);
        if (at !== null) {
          if (at !== boardId) throw taken();
          return null;
        }
        if (count('SELECT count(*) AS n FROM labels WHERE board_id = ?', boardId) >= LIMITS.labels) {
          throw full('A board', LIMITS.labels, 'labels');
        }
        limitCreates(userId);
        db.prepare('INSERT INTO labels (id, board_id, name, colour, created_at) VALUES (?, ?, ?, ?, ?)').run(
          id,
          boardId,
          name,
          colour,
          ctx.now(),
        );
        return { id, name, colour };
      });
      if (!made) {
        live.already(reply, boardId);
        return db.prepare('SELECT id, name, colour FROM labels WHERE id = ?').get(id) as unknown as Label;
      }
      live.tell(reply, boardId, 'head');
      reply.code(201);
      return made;
    },
  );

  app.patch<ById & { Body: Omit<Label, 'id'> }>(
    '/api/labels/:id',
    { schema: { params, body: object(label) } },
    (req, reply) => {
      const { boardId } = access(ctx, req, 'label', req.params.id, 'editor');
      const { colour } = req.body;
      db.prepare('UPDATE labels SET name = ?, colour = ? WHERE id = ?').run(
        readName(req.body.name),
        colour,
        req.params.id,
      );
      live.tell(reply, boardId, 'head');
      return done(reply);
    },
  );

  app.delete<ById>('/api/labels/:id', byId, (req, reply) => {
    const { boardId } = access(ctx, req, 'label', req.params.id, 'editor');
    db.prepare('DELETE FROM labels WHERE id = ?').run(req.params.id);
    live.tell(reply, boardId, 'head');
    return done(reply);
  });

  app.put<OnCard>('/api/cards/:id/labels/:labelId', onCard, (req, reply) => {
    const { id, labelId } = req.params;
    const { boardId } = access(ctx, req, 'card', id, 'editor');
    // Only the board's own: another board's label would show its name here.
    if (boardOf(db, 'label', labelId) !== boardId) throw new Refusal(404, 'label_gone', 'That label was deleted');
    db.prepare('INSERT INTO card_labels (card_id, label_id) VALUES (?, ?) ON CONFLICT DO NOTHING').run(id, labelId);
    live.tell(reply, boardId, { card: id });
    return done(reply);
  });

  app.delete<OnCard>('/api/cards/:id/labels/:labelId', onCard, (req, reply) => {
    const { id, labelId } = req.params;
    const { boardId } = access(ctx, req, 'card', id, 'editor');
    db.prepare('DELETE FROM card_labels WHERE card_id = ? AND label_id = ?').run(id, labelId);
    live.tell(reply, boardId, { card: id });
    return done(reply);
  });

  app.post<ById & { Body: CreateRequest }>(
    '/api/cards/:id/items',
    { schema: { params, body: create } },
    (req, reply): ChecklistItem => {
      const cardId = req.params.id;
      const { boardId, userId } = access(ctx, req, 'card', cardId, 'editor');
      const { id } = req.body;
      const wanted = readTitle(req.body.title);
      const { item, isNew } = tx(db, () => {
        const old = db.prepare('SELECT card_id, title, done FROM checklist_items WHERE id = ?').get(id) as
          { card_id: string; title: string; done: number } | undefined;
        if (old) {
          if (old.card_id !== cardId) throw taken();
          return { item: { id, title: old.title, done: old.done === 1 }, isNew: false };
        }
        if (count('SELECT count(*) AS n FROM checklist_items WHERE card_id = ?', cardId) >= LIMITS.items) {
          throw full('A checklist', LIMITS.items, 'items');
        }
        limitCreates(userId);
        const { position } = placeIn(db, 'items', cardId, id, { prev: null, next: null });
        db.prepare('INSERT INTO checklist_items (id, card_id, title, position) VALUES (?, ?, ?, ?)').run(
          id,
          cardId,
          wanted,
          position,
        );
        return { item: { id, title: wanted, done: false }, isNew: true };
      });
      if (isNew) {
        live.tell(reply, boardId, { card: cardId, details: true });
        reply.code(201);
      } else live.already(reply, boardId);
      return item;
    },
  );

  const cardOf = (itemId: string) =>
    (db.prepare('SELECT card_id AS card FROM checklist_items WHERE id = ?').get(itemId) as { card: string }).card;

  app.patch<ById & { Body: ItemChange }>(
    '/api/items/:id',
    { schema: { params, body: object({ title, done: { type: 'boolean' } }, []) } },
    (req, reply) => {
      const { boardId } = access(ctx, req, 'item', req.params.id, 'editor');
      const wanted = req.body.title === undefined ? null : readTitle(req.body.title);
      const ticked = req.body.done === undefined ? null : Number(req.body.done);
      db.prepare('UPDATE checklist_items SET title = coalesce(?, title), done = coalesce(?, done) WHERE id = ?').run(
        wanted,
        ticked,
        req.params.id,
      );
      live.tell(reply, boardId, { card: cardOf(req.params.id), details: true });
      return done(reply);
    },
  );

  app.delete<ById>('/api/items/:id', byId, (req, reply) => {
    const { boardId } = access(ctx, req, 'item', req.params.id, 'editor');
    const card = cardOf(req.params.id);
    db.prepare('DELETE FROM checklist_items WHERE id = ?').run(req.params.id);
    live.tell(reply, boardId, { card, details: true });
    return done(reply);
  });

  app.post<ById & { Body: Place }>(
    '/api/items/:id/move',
    { schema: { params, body: object(place) } },
    (req, reply): Moved => {
      const { id } = req.params;
      const { boardId } = access(ctx, req, 'item', id, 'editor');
      const card = cardOf(id);
      const moved = tx(db, () => {
        const { position, after } = placeIn(db, 'items', card, id, req.body);
        db.prepare('UPDATE checklist_items SET position = ? WHERE id = ?').run(position, id);
        return { after };
      });
      live.tell(reply, boardId, { card, details: true });
      return moved;
    },
  );
}
