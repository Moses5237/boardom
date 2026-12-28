import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import type { Session, User } from '../../shared/src/api.ts';
import { tx } from './db.ts';
import type { Db } from './db.ts';
import { PERSON } from './views.ts';
import { DAY, HOUR, MINUTE } from './limits.ts';

const ACCESS_TTL_MS = 15 * MINUTE;
export const REFRESH_TTL_MS = 30 * DAY;
/** How long the token before the newest still works, once, for an answer that was lost on the way. */
const LOST_ANSWER_MS = HOUR;

export interface Issued {
  session: Session;
  refreshToken: string;
}

/** Under the secret, so that changing it ends every session. */
const hashToken = (secret: Buffer, token: string) =>
  createHmac('sha256', secret).update(`refresh|${token}`).digest('base64url');

// An access token is "<session id>.<expiry>.<signature>". The session's own row is read on every
// request, so ending a session takes effect at once.

function sign(secret: Buffer, body: string): Buffer {
  return createHmac('sha256', secret).update(`access|${body}`).digest();
}

function issue(db: Db, secret: Buffer, sessionId: string, userId: string, now: number): Issued {
  const refreshToken = randomBytes(32).toString('base64url');
  db.prepare('INSERT INTO refresh_tokens (token_hash, session_id, expires_at) VALUES (?, ?, ?)').run(
    hashToken(secret, refreshToken),
    sessionId,
    now + REFRESH_TTL_MS,
  );
  const expiresAt = now + ACCESS_TTL_MS;
  const body = `${sessionId}.${expiresAt}`;
  const accessToken = `${body}.${sign(secret, body).toString('base64url')}`;
  const user = db.prepare(`SELECT ${PERSON}, u.email FROM users u WHERE u.id = ?`).get(userId) as unknown as User;
  return { session: { accessToken, expiresAt, user: { ...user } }, refreshToken };
}

/** Call inside the transaction that made or checked the user. */
export function startSession(db: Db, secret: Buffer, userId: string, now: number): Issued {
  const id = randomUUID();
  db.prepare('INSERT INTO sessions (id, user_id, created_at) VALUES (?, ?, ?)').run(id, userId, now);
  return issue(db, secret, id, userId, now);
}

export interface SignedIn {
  sessionId: string;
  user: User;
}

export function readAccess(db: Db, secret: Buffer, token: string, now: number): SignedIn | null {
  const [sessionId, expiry, signature, extra] = token.split('.');
  if (!sessionId || !expiry || !signature || extra !== undefined) return null;
  const want = sign(secret, `${sessionId}.${expiry}`);
  const got = Buffer.from(signature, 'base64url');
  if (want.length !== got.length || !timingSafeEqual(want, got) || Number(expiry) <= now) return null;
  const user = db
    .prepare(
      `SELECT ${PERSON}, u.email FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.id = ? AND s.ended_at IS NULL`,
    )
    .get(sessionId) as User | undefined;
  return user ? { sessionId, user: { ...user } } : null;
}

export type Refreshed = { ok: true; issued: Issued } | { ok: false; reused: boolean };

/**
 * Trades a refresh token for a new pair. Each works once. The one just before the newest works once
 * more within the hour, because its answer may have been lost; the pair from that lost answer then
 * stops working, so only one is ever live. Anything else already used means someone holds a copy,
 * and the session ends.
 */
export function refresh(db: Db, secret: Buffer, presented: string, now: number): Refreshed {
  return tx(db, () => {
    const hash = hashToken(secret, presented);
    const row = db
      .prepare(
        `SELECT r.session_id, r.expires_at, r.rotated_at, r.spent_at, s.ended_at, s.user_id
         FROM refresh_tokens r JOIN sessions s ON s.id = r.session_id
         WHERE r.token_hash = ?`,
      )
      .get(hash) as
      | {
          session_id: string;
          expires_at: number;
          rotated_at: number | null;
          spent_at: number | null;
          ended_at: number | null;
          user_id: string;
        }
      | undefined;
    if (!row || row.ended_at !== null || row.expires_at <= now) return { ok: false, reused: false };
    if (row.rotated_at === null) {
      db.prepare('UPDATE refresh_tokens SET rotated_at = ? WHERE token_hash = ?').run(now, hash);
    } else {
      const newer = db
        .prepare('SELECT 1 FROM refresh_tokens WHERE session_id = ? AND rotated_at > ?')
        .get(row.session_id, row.rotated_at);
      if (row.spent_at !== null || newer || now - row.rotated_at > LOST_ANSWER_MS) {
        endSession(db, row.session_id, now);
        return { ok: false, reused: true };
      }
      db.prepare('UPDATE refresh_tokens SET spent_at = ? WHERE token_hash = ?').run(now, hash);
      db.prepare(
        'UPDATE refresh_tokens SET rotated_at = ?, spent_at = ? WHERE session_id = ? AND rotated_at IS NULL',
      ).run(now, now, row.session_id);
    }
    return { ok: true, issued: issue(db, secret, row.session_id, row.user_id, now) };
  });
}

export function endSession(db: Db, sessionId: string, now: number): void {
  db.prepare('UPDATE sessions SET ended_at = ? WHERE id = ? AND ended_at IS NULL').run(now, sessionId);
}

/** Ends the session a refresh token belongs to, used or not. */
export function endByRefresh(db: Db, secret: Buffer, presented: string, now: number): void {
  db.prepare(
    `UPDATE sessions SET ended_at = ?
     WHERE ended_at IS NULL AND id = (SELECT session_id FROM refresh_tokens WHERE token_hash = ?)`,
  ).run(now, hashToken(secret, presented));
}

export function endSessions(db: Db, userId: string, now: number, except: string | null = null): void {
  db.prepare('UPDATE sessions SET ended_at = ? WHERE user_id = ? AND ended_at IS NULL AND id IS NOT ?').run(
    now,
    userId,
    except,
  );
}
