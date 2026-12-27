import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { DAY } from './limits.ts';
import { REFRESH_TTL_MS } from './sessions.ts';

// The refresh token is in a cookie script can't read. "__Host-" keeps other sites under the same
// parent domain from reading or replacing it. Browsers count those as the same site, so SameSite
// doesn't stop them: the exact Origin check (app.ts) and the CSRF value do.

const REFRESH_COOKIE = '__Host-boardom_session';
/** Readable by our page, which sends it back in the header. */
const CSRF_COOKIE = '__Host-boardom_csrf';
const CSRF_HEADER = 'x-csrf-token';

/** Only spaces and tabs are trimmed: a sibling site may plant a name that is ours after some other
 *  space, which the browser doesn't hold to the "__Host-" rules. A name sent twice counts as absent. */
function cookie(req: FastifyRequest, name: string): string | undefined {
  const values = (req.headers.cookie ?? '')
    .split(';')
    .map((part) => part.replace(/^[ \t]+|[ \t]+$/g, ''))
    .filter((part) => part.startsWith(`${name}=`))
    .map((part) => part.slice(name.length + 1));
  return values.length === 1 ? values[0] : undefined;
}

// Browsers that have logged in to an account share a count of wrong passwords apart from everyone
// else's, so a stranger's wrong tries can't lock its owner out. One count for all of them: collecting
// these cookies with a stolen session gains nothing. The value is "<expiry>.<signature over it and the email>".

const KNOWN_COOKIE = '__Host-boardom_known';
const KNOWN_MS = 365 * DAY;

const signKnown = (secret: Buffer, expiry: string, email: string) =>
  createHmac('sha256', secret).update(`known|${expiry}|${email}`).digest('base64url');

/** Whether this browser has logged in to this account within the last year. */
export function isKnownBrowser(req: FastifyRequest, secret: Buffer, email: string, now: number): boolean {
  const [expiry, signature] = cookie(req, KNOWN_COOKIE)?.split('.') ?? [];
  if (!expiry || !signature) return false;
  return same(signature, signKnown(secret, expiry, email)) && Number(expiry) > now;
}

/** After a log in, never after a refresh. */
export function rememberBrowser(reply: FastifyReply, secret: Buffer, email: string, now: number): void {
  const expiry = String(now + KNOWN_MS);
  const attributes = `Path=/; Secure; SameSite=Strict; Max-Age=${KNOWN_MS / 1000}; HttpOnly`;
  reply.header('set-cookie', `${KNOWN_COOKIE}=${expiry}.${signKnown(secret, expiry, email)}; ${attributes}`);
}

function same(a: string, b: string): boolean {
  const [x, y] = [Buffer.from(a), Buffer.from(b)];
  return x.length === y.length && timingSafeEqual(x, y);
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
  return same(sent, kept) ? token : null;
}
