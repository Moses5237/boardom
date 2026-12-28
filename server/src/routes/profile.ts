import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { AboutRequest, PictureSaved, User } from '../../../shared/src/api.ts';
import { LIMITS } from '../../../shared/src/limits.ts';
import { notFound } from '../boards.ts';
import { tx } from '../db.ts';
import { refuseFor, Refusal, signedIn } from '../http.ts';
import type { Ctx } from '../http.ts';
import { cleanJpeg } from '../jpeg.ts';
import { HOUR, overLimit } from '../limits.ts';
import type { Limit } from '../limits.ts';
import { oneLine } from '../text.ts';
import { byId, done, object } from './common.ts';
import type { ById } from './common.ts';

// What people show of themselves: a picture, and a line about what they are doing.

/** Per person. Each change is told to everyone on their boards. */
const CHANGES: Limit = { scope: 'profile', max: 30, windowMs: HOUR };

const PICTURE_TYPE = 'image/jpeg';

export function profileRoutes(app: FastifyInstance, ctx: Ctx): void {
  const { db, live } = ctx;

  const limitChanges = (userId: string) => {
    refuseFor(overLimit(db, ctx.config.secret, CHANGES, userId, ctx.now()), 'Too many changes.');
  };

  /** Everyone on their boards has them on the page, and so have their own other tabs and devices. */
  function tellAll(reply: FastifyReply, userId: string): void {
    const boards = db.prepare('SELECT board_id AS id FROM board_members WHERE user_id = ?').all(userId);
    for (const { id } of boards as { id: string }[]) live.tell(reply, id, 'head');
    live.tellPeople([userId]);
  }

  app.get('/api/account', (req): User => signedIn(ctx, req).user);

  app.put<{ Body: AboutRequest }>(
    '/api/account/about',
    { schema: { body: object({ about: { type: 'string', maxLength: LIMITS.about } }) } },
    (req, reply) => {
      const { user } = signedIn(ctx, req);
      const about = oneLine(req.body.about);
      if (about !== user.about) {
        tx(db, () => {
          limitChanges(user.id);
          db.prepare('UPDATE users SET about = ? WHERE id = ?').run(about, user.id);
        });
        tellAll(reply, user.id);
      }
      return done(reply);
    },
  );

  // Of its own, so that only this address takes a picture.
  app.register((scope, _options, ready) => {
    scope.addContentTypeParser(PICTURE_TYPE, { parseAs: 'buffer', bodyLimit: LIMITS.picture }, (_req, body, next) => {
      next(null, body);
    });
    scope.put('/api/account/picture', (req, reply): PictureSaved => {
      const { user } = signedIn(ctx, req);
      const data = Buffer.isBuffer(req.body) ? cleanJpeg(req.body) : null;
      if (!data) throw new Refusal(400, 'bad_picture', 'Couldn’t use that picture. Choose another one.');
      // A new one gets a new address, so the old one is never shown from a browser's memory.
      const picture = randomUUID();
      tx(db, () => {
        limitChanges(user.id);
        db.prepare('DELETE FROM pictures WHERE user_id = ?').run(user.id);
        db.prepare('INSERT INTO pictures (id, user_id, data) VALUES (?, ?, ?)').run(picture, user.id, data);
      });
      tellAll(reply, user.id);
      return { picture };
    });
    ready();
  });

  app.delete('/api/account/picture', (req, reply) => {
    const { user } = signedIn(ctx, req);
    const { changes } = db.prepare('DELETE FROM pictures WHERE user_id = ?').run(user.id);
    if (changes) tellAll(reply, user.id);
    return done(reply);
  });

  /** Without logging in: a page can't send its token for an <img>. The address can't be guessed, and only people
   *  on a board with them are given it. */
  app.get<ById>('/api/pictures/:id', byId, (req, reply) => {
    const { id } = req.params;
    const row = db.prepare('SELECT data FROM pictures WHERE id = ?').get(id) as { data: Uint8Array } | undefined;
    if (!row) throw notFound();
    const etag = `"${id}"`;
    // Asked for each time, so that one that was taken away shows nowhere any more.
    reply.headers({ 'cache-control': 'private, no-cache', etag, 'cross-origin-resource-policy': 'same-origin' });
    // Caddy marks the ones it has compressed as weak.
    if (req.headers['if-none-match']?.includes(etag)) return reply.code(304).send();
    return reply.type(PICTURE_TYPE).send(Buffer.from(row.data));
  });
}
