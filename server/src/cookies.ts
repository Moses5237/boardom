import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { REFRESH_TTL_MS } from './sessions.ts';

// The refresh token is in a cookie script can't read. "__Host-" keeps other sites under the same
// parent domain from reading or replacing it. Browsers count those as the same site, so SameSite
// doesn't stop them: the exact Origin check (app.ts) and the CSRF value do.

const REFRESH_COOKIE = '__Host-boardom_session';
/** Readable by our page, which sends it back in the header. */
const CSRF_COOKIE = '__Host-boardom_csrf';
const CSRF_HEADER = 'x-csrf-token';

function cookie(req: FastifyRequest, name: string): string | undefined {
  for (const part of req.headers.cookie?.split(';') ?? []) {
    const [key, value] = part.trim().split('=', 2);
    if (key === name) return value;
  }
  return undefined;
}

function set(reply: FastifyReply, refreshToken: string, csrf: string, maxAge: number): void {
  const attributes = `Path=/; Secure; SameSite=Strict; Max-Age=${maxAge}`;
  reply.header('set-cookie', [
    `${REFRESH_COOKIE}=${refreshToken}; ${attributes}; HttpOnly`,
    `${CSRF_COOKIE}=${csrf}; ${attributes}`,
  ]);
}

export function setCookies(reply: FastifyReply, refreshToken: string): void {
  set(reply, refreshToken, randomBytes(32).toString('base64url'), REFRESH_TTL_MS / 1000);
}

export function clearCookies(reply: FastifyReply): void {
  set(reply, '', '', 0);
}

/** The refresh token, if the request also carries the CSRF value. */
export function refreshCookie(req: FastifyRequest): string | null {
  const sent = req.headers[CSRF_HEADER];
  const kept = cookie(req, CSRF_COOKIE);
  const token = cookie(req, REFRESH_COOKIE);
  if (typeof sent !== 'string' || !kept || !token) return null;
  const a = Buffer.from(sent);
  const b = Buffer.from(kept);
  return a.length === b.length && timingSafeEqual(a, b) ? token : null;
}
