import type { FastifyReply } from 'fastify';
import { LIMITS } from '../../../shared/src/limits.ts';
import { refuseFor, Refusal } from '../http.ts';
import type { Ctx } from '../http.ts';
import { HOUR, overLimit } from '../limits.ts';
import type { Limit } from '../limits.ts';
import { oneLine } from '../text.ts';

// What the routes share.

/** Per person. Far above what anyone does by hand; it bounds what one account can store. */
const CREATES: Limit = { scope: 'creates', max: 2000, windowMs: HOUR };

/** One spelling only, so the same id can't be written two ways. */
export const uuid = { type: 'string', pattern: '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' };
export const title = { type: 'string', maxLength: LIMITS.title };
export const neighbour = { type: ['string', 'null'], maxLength: 36 };

export const params = { type: 'object', properties: { id: uuid }, required: ['id'] };
export const object = (properties: Record<string, object>, required = Object.keys(properties)) => ({
  type: 'object',
  properties,
  required,
});
export const byId = { schema: { params } };
export const create = object({ id: uuid, title });
export const rename = { schema: { params, body: object({ title }) } };
export const place = { prev: neighbour, next: neighbour };

export interface ById {
  Params: { id: string };
}

export function readTitle(raw: string): string {
  const clean = oneLine(raw);
  if (!clean) throw new Refusal(400, 'bad_title', 'Enter a title');
  return clean;
}

const EMAIL = /^[!-~]+@[A-Za-z0-9.-]+\.[A-Za-z0-9-]+$/;
/** Mail addresses are put between < and >, and in a header. */
const NOT_IN_EMAIL = /[<>()[\]\\,;:"]|@.*@/;

export function readEmail(raw: string): string {
  if (!EMAIL.test(raw) || NOT_IN_EMAIL.test(raw))
    throw new Refusal(400, 'bad_email', 'Enter an email address, such as name@example.com');
  return raw.toLowerCase();
}

export const full = (what: string, max: number, of: string) =>
  new Refusal(409, 'full', `${what} can have up to ${max} ${of}`);
/** The id belongs to something else. A browser that makes its ids at random never gets here. */
export const taken = () => new Refusal(409, 'id_taken', 'Couldn’t add that. Try again.');

export const done = (reply: FastifyReply) => reply.code(204).send();

export function countersOn({ db, config, now }: Ctx) {
  return {
    count: (sql: string, id: string) => (db.prepare(sql).get(id) as { n: number }).n,
    /** Only for what is really made or changed: sending again what was saved is never refused. A refusal rolls back,
     *  its own count too, so the count stays at the limit. */
    limitCreates: (userId: string) => {
      refuseFor(overLimit(db, config.secret, CREATES, userId, now()), 'Too many changes.');
    },
  };
}
