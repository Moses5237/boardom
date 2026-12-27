import { copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { readConfig } from './config.ts';
import { MIGRATIONS, schemaVersion } from './db.ts';

// Run by deploy/backup.sh and deploy/restore.sh:
//   node backup.ts save              a consistent copy while the server runs; prints its path
//   node backup.ts restore <file>    puts a copy back; the server must be stopped

const KEEP = 14;
const NAME = /^boardom-.*\.db$/;
const UNFINISHED = /^boardom-.*\.db\.part$/;
/** SQLite's own code for a database another process has open. */
const SQLITE_BUSY = 5;

const stamp = (now: Date) => now.toISOString().replace(/[:.]/g, '-');

function check(path: string): void {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const result = db.prepare('PRAGMA integrity_check').get()?.['integrity_check'];
    if (result !== 'ok') throw new Error(`${path} is damaged: ${String(result)}`);
    const version = schemaVersion(db);
    // An empty file is a sound, empty database to SQLite.
    if (version < 1) throw new Error(`${path} is not a Boardom backup`);
    if (version > MIGRATIONS.length) throw new Error(`${path} is from a newer build: deploy that one first`);
  } finally {
    db.close();
  }
}

export function save(dataDir: string, now: Date): string {
  const dir = join(dataDir, 'backups');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  for (const name of readdirSync(dir)) if (UNFINISHED.test(name)) rmSync(join(dir, name));
  const path = join(dir, `boardom-${stamp(now)}.db`);
  // Under another name until it is whole and checked, so a stopped run leaves nothing to trust.
  const part = `${path}.part`;
  const db = new DatabaseSync(join(dataDir, 'boardom.db'), { readOnly: true, timeout: 5000 });
  try {
    db.prepare('VACUUM INTO ?').run(part);
  } finally {
    db.close();
  }
  check(part);
  renameSync(part, path);
  const old = readdirSync(dir).filter((name) => NAME.test(name));
  for (const name of old.sort().slice(0, -KEEP)) rmSync(join(dir, name));
  return path;
}

/** Folds the write-ahead log into the live file. Refused while the server runs; a file too damaged to
 *  open is left as it is, since replacing it is what a restore is for. */
function settle(live: string): void {
  try {
    const db = new DatabaseSync(live, { timeout: 2000 });
    try {
      db.exec('PRAGMA journal_mode = DELETE');
    } finally {
      db.close();
    }
  } catch (err) {
    if ((err as { errcode?: number }).errcode === SQLITE_BUSY) throw err;
    console.error('the database being replaced is damaged; it is kept as it is');
  }
}

/** What the backup remembers as logged in may have been logged out since, perhaps because of a theft. */
function endAccess(path: string, now: Date): void {
  const db = new DatabaseSync(path);
  try {
    db.exec('PRAGMA journal_mode = DELETE');
    db.prepare('UPDATE sessions SET ended_at = ? WHERE ended_at IS NULL').run(now.getTime());
    db.exec('DELETE FROM email_codes');
  } finally {
    db.close();
  }
}

/** The database being replaced is kept beside it. Returns its path, or null when there was none. */
export function restore(dataDir: string, from: string, now: Date): string | null {
  check(from);
  const live = join(dataDir, 'boardom.db');
  const next = `${live}.next`;
  const kept = `${live}.before-restore-${stamp(now)}`;
  try {
    copyFileSync(from, next);
    endAccess(next, now);
    if (existsSync(live)) settle(live);
    const parts = ['', '-wal', '-shm'].filter((part) => existsSync(live + part));
    for (const part of parts) copyFileSync(live + part, kept + part);
    // A log left beside the restored file would be played into it.
    for (const part of parts) if (part) rmSync(live + part);
    renameSync(next, live);
    return parts.length ? kept : null;
  } finally {
    rmSync(next, { force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const { dataDir } = readConfig(process.env);
  const [, , command, file] = process.argv;
  if (command === 'save') console.log(save(dataDir, new Date()));
  else if (command === 'restore' && file)
    console.log(`replaced database kept at: ${restore(dataDir, file, new Date())}`);
  else throw new Error('usage: backup.ts save | restore <file>');
}
