import type { FastifyReply, FastifyRequest } from 'fastify';
import type { ApiError } from '../../shared/src/api.ts';
import type { Config } from './config.ts';
import type { Db } from './db.ts';
import type { Live } from './live.ts';
import type { Mail } from './mails.ts';
import { readAccess } from './sessions.ts';
import type { SignedIn } from './sessions.ts';

/** What every route works with. */
export interface Ctx {
  config: Config;
  db: Db;
  now: () => number;
  /** Sends in the background: the answer must not wait for it, or its timing would say who has an account. */
  mail: (to: string, mail: Mail) => void;
  hash: (password: string) => Promise<string>;
  live: Live;
}

/** Thrown to answer a request with an error the person or the web app can act on. */
export class Refusal extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly retryAfterMs: number;

  constructor(statusCode: number, code: string, message: string, retryAfterMs = 0) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.retryAfterMs = retryAfterMs;
  }
}

export function fail(reply: FastifyReply, status: number, error: string, message: string): FastifyReply {
  const body: ApiError = { error, message };
  return reply.code(status).send(body);
}

/** The signed-in person, read from the database on every request. */
export function signedIn(ctx: Ctx, req: FastifyRequest): SignedIn {
  const token = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '')?.[1];
  const who = token && readAccess(ctx.db, ctx.config.secret, token, ctx.now());
  if (!who) throw new Refusal(401, 'signed_out', 'Log in again');
  return who;
}

/** Refuses when there is a wait. */
export function refuseFor(waitMs: number, what = 'Too many tries.'): void {
  if (waitMs <= 0) return;
  const minutes = Math.ceil(waitMs / 60_000);
  const when = minutes === 1 ? 'in a minute' : `in ${minutes} minutes`;
  throw new Refusal(429, 'too_many_tries', `${what} Try again ${when}.`, waitMs);
}
