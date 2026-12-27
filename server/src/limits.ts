import { createHmac } from 'node:crypto';
import { isIPv6 } from 'node:net';
import type { Db } from './db.ts';

// Limits live in the database, so a restart hands out no fresh allowance. Keys are HMACs under the
// server's secret: the tables hold no addresses or emails.

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

export interface Limit {
  scope: string;
  max: number;
  windowMs: number;
}

const keyOf = (secret: Buffer, scope: string, key: string) =>
  createHmac('sha256', secret).update(`limit|${scope}|${key}`).digest('base64url');

/** Counts one use of `key`. How long to wait when that is over the limit, else 0. */
export function overLimit(db: Db, secret: Buffer, limit: Limit, key: string, now: number): number {
  const row = db
    .prepare(
      `INSERT INTO rate_limits (key, count, reset_at) VALUES (:key, 1, :end)
       ON CONFLICT (key) DO UPDATE SET
         count = CASE WHEN reset_at <= :now THEN 1 ELSE count + 1 END,
         reset_at = CASE WHEN reset_at <= :now THEN :end ELSE reset_at END
       RETURNING count, reset_at`,
    )
    .get({ key: keyOf(secret, limit.scope, key), now, end: now + limit.windowMs }) as {
    count: number;
    reset_at: number;
  };
  return row.count > limit.max ? row.reset_at - now : 0;
}

const FREE_TRIES = 5;
const MAX_WAIT_MS = 15 * MINUTE;

/** Whose wrong passwords are counted. The kind is part of the key, so an address someone types can't be
 *  made to match another kind. */
export interface Who {
  /** An address; all browsers that have logged in to it before; or one session. */
  kind: 'address' | 'known' | 'session';
  id: string;
}

const loginKey = (secret: Buffer, who: Who) => keyOf(secret, `login-${who.kind}`, who.id);

/** Counts one try at a password. How long to wait when it may not go ahead, else 0. After
 *  five tries each further one doubles the wait. Counted before the slow check, so a burst sent
 *  together can't all slip past. */
export function loginWait(db: Db, secret: Buffer, who: Who, now: number): number {
  const key = loginKey(secret, who);
  const row = db.prepare('SELECT count, blocked_until, last_at FROM login_failures WHERE key = ?').get(key) as
    { count: number; blocked_until: number; last_at: number } | undefined;
  if (row && row.blocked_until > now) return row.blocked_until - now;
  const count = row && now - row.last_at < DAY ? row.count + 1 : 1;
  const wait = count < FREE_TRIES ? 0 : Math.min(MAX_WAIT_MS, 1000 * 2 ** Math.min(count - FREE_TRIES, 20));
  db.prepare(
    `INSERT INTO login_failures (key, count, blocked_until, last_at) VALUES (?, ?, ?, ?)
     ON CONFLICT (key) DO UPDATE SET
       count = excluded.count, blocked_until = excluded.blocked_until, last_at = excluded.last_at`,
  ).run(key, count, now + wait, now);
  return 0;
}

export function clearLoginWait(db: Db, secret: Buffer, who: Who): void {
  db.prepare('DELETE FROM login_failures WHERE key = ?').run(loginKey(secret, who));
}

/** One home or office: an IPv4 address, or an IPv6 /64, since one line is given all of those. */
export function network(ip: string): string {
  const v4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)?.[1];
  if (v4) return v4;
  const plain = ip.split('%')[0] ?? ip;
  if (!isIPv6(plain)) return plain;
  const [head = '', tail] = plain.split('::');
  const groups = head ? head.split(':') : [];
  if (tail !== undefined) {
    const rest = tail ? tail.split(':').length : 0;
    while (groups.length < 8 - rest) groups.push('0');
    if (rest) groups.push(...tail.split(':'));
  }
  return groups
    .slice(0, 4)
    .map((g) => parseInt(g, 16).toString(16))
    .join(':');
}
