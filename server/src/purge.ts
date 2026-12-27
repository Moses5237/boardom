import type { Db } from './db.ts';
import { tx } from './db.ts';
import { DAY } from './limits.ts';

/** Deletes what has run out: codes, limits, and sessions nobody can use again. */
export function purge(db: Db, now: number): void {
  tx(db, () => {
    db.prepare('DELETE FROM email_codes WHERE expires_at <= ?').run(now);
    db.prepare('DELETE FROM rate_limits WHERE reset_at <= ?').run(now);
    db.prepare('DELETE FROM login_failures WHERE last_at <= ? AND blocked_until <= ?').run(now - DAY, now);
    db.prepare('DELETE FROM refresh_tokens WHERE expires_at <= ?').run(now);
    db.exec('DELETE FROM sessions WHERE id NOT IN (SELECT session_id FROM refresh_tokens)');
  });
}
