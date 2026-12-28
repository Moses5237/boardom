import type { Db } from './db.ts';
import { tx } from './db.ts';
import { DAY, HOUR } from './limits.ts';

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

/** Purges now and every hour, and moves the log into the file: until then what was deleted can still be
 *  read in one of them. A failure (a locked database, a full disk) waits for the next hour: old
 *  rows are no reason to stop the site. Gives back what stops it. */
export function keepPurged(db: Db, log: { error: (what: object, message: string) => void }): () => void {
  const run = () => {
    try {
      purge(db, Date.now());
      db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    } catch (err) {
      log.error({ err }, 'old rows were not purged');
    }
  };
  run();
  const timer = setInterval(run, HOUR);
  return () => {
    clearInterval(timer);
  };
}
