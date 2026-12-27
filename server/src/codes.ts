import { createHmac, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import type { Db } from './db.ts';
import { MINUTE } from './limits.ts';

// Six-digit codes sent by mail to finish a sign-up or a password reset. Each request is a row of its
// own, known by an id only the browser that asked gets back. So a code works only in that browser,
// and with the password typed there: nobody can swap in theirs by signing up with the same address.

export type Purpose = 'signup' | 'reset';

const CODE_TTL_MS = 10 * MINUTE;
const MAX_TRIES = 5;

interface NewCode {
  purpose: Purpose;
  email: string;
  /** For a sign-up. */
  name?: string;
  passwordHash?: string;
}

export interface UsedCode {
  email: string;
  name: string | null;
  passwordHash: string | null;
}

const mac = (secret: Buffer, id: string, code: string) =>
  createHmac('sha256', secret).update(`code|${id}|${code}`).digest();

export function makeCode(db: Db, secret: Buffer, c: NewCode, now: number): { id: string; code: string } {
  const id = randomUUID();
  const code = String(randomInt(1_000_000)).padStart(6, '0');
  db.prepare(
    `INSERT INTO email_codes (id, purpose, email, name, password_hash, code_hash, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    c.purpose,
    c.email,
    c.name ?? null,
    c.passwordHash ?? null,
    mac(secret, id, code).toString('base64url'),
    now + CODE_TTL_MS,
  );
  return { id, code };
}

/** Uses up the code if it is right. Null when it is wrong, old, used or tried too often: all the same to
 *  the caller. Call inside the transaction that acts on it, and let that commit, or tries go uncounted. */
export function useCode(
  db: Db,
  secret: Buffer,
  purpose: Purpose,
  id: string,
  code: string,
  now: number,
): UsedCode | null {
  const row = db
    .prepare(
      `UPDATE email_codes SET tries = tries + 1
       WHERE id = ? AND purpose = ? AND expires_at > ? AND tries < ?
       RETURNING email, name, password_hash, code_hash`,
    )
    .get(id, purpose, now, MAX_TRIES) as
    { email: string; name: string | null; password_hash: string | null; code_hash: string } | undefined;
  if (!row || !timingSafeEqual(Buffer.from(row.code_hash, 'base64url'), mac(secret, id, code))) return null;
  // Every other code for this address goes too: they were asked for before this one worked.
  db.prepare('DELETE FROM email_codes WHERE email = ? AND purpose = ?').run(row.email, purpose);
  return { email: row.email, name: row.name, passwordHash: row.password_hash };
}

/** The address a request was made for, which the browser that made it already knows. */
export function codeEmail(db: Db, id: string): string | null {
  const row = db.prepare('SELECT email FROM email_codes WHERE id = ?').get(id) as { email: string } | undefined;
  return row?.email ?? null;
}
