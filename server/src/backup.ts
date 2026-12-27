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
    if (result !== 'ok') throw new Error(`it is damaged: ${String(result)}`);
    const version = schemaVersion(db);
    // An empty file is a sound, empty database to SQLite.
    if (version < 1) throw new Error('it is not a Boardom backup');
    if (version > MIGRATIONS.length) throw new Error('it is from a newer build: deploy that one first');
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

/** Throws when the server has the live file open. Opening it plays its log in, so copies are made first;
 *  a file too damaged to open is no obstacle, since replacing it is what a restore is for. */
function refuseIfInUse(live: string): void {
  try {
    const db = new DatabaseSync(live, { timeout: 2000 });
    try {
      db.exec('PRAGMA journal_mode = DELETE');
    } finally {
      db.close();
    }
  } catch (err) {
    // The low byte: SQLite adds detail above it.
    if (((err as { errcode?: number }).errcode ?? 0) % 256 === SQLITE_BUSY) throw err;
    console.error('the database being replaced is damaged');
  }
}

/** Plays in any log or unfinished journal beside the file, leaving one whole file. */
function foldLogs(path: string): void {
  const db = new DatabaseSync(path);
  try {
    db.exec('PRAGMA journal_mode = DELETE');
  } finally {
    db.close();
  }
}

/** What the backup remembers as logged in may have been logged out since, perhaps because of a theft. */
function endAccess(path: string, now: Date): void {
  const db = new DatabaseSync(path);
  try {
    db.prepare('UPDATE sessions SET ended_at = ? WHERE ended_at IS NULL').run(now.getTime());
    db.exec('DELETE FROM email_codes');
  } finally {
    db.close();
  }
}

const PARTS = ['', '-wal', '-shm', '-journal'];

function copyAll(from: string, to: string): string[] {
  const parts = PARTS.filter((part) => existsSync(from + part));
  for (const part of parts) copyFileSync(from + part, to + part);
  return parts;
}

function removeAll(path: string): void {
  for (const part of PARTS) rmSync(path + part, { force: true });
}

/** The database being replaced is kept beside it, exactly as it was, with its logs. Returns its path, or
 *  null when there was none. `from` may be such a kept one: rows that are only in its log come too. */
export function restore(dataDir: string, from: string, now: Date): string | null {
  const live = join(dataDir, 'boardom.db');
  const next = `${live}.next`;
  const kept = `${live}.before-restore-${stamp(now)}`;
  try {
    removeAll(next);
    if (!copyAll(from, next).includes('')) throw new Error(`no such file: ${from}`);
    try {
      foldLogs(next);
      check(next);
    } catch (err) {
      throw new Error(`${from} can't be restored: ${err instanceof Error ? err.message : String(err)}`, { cause: err });
    }
    endAccess(next, now);
    let parts: string[];
    try {
      parts = copyAll(live, kept);
      if (existsSync(live)) refuseIfInUse(live);
    } catch (err) {
      removeAll(kept);
      throw err;
    }
    // A log left beside the restored file would be played into it.
    for (const part of PARTS) if (part) rmSync(live + part, { force: true });
    renameSync(next, live);
    return parts.length ? kept : null;
  } finally {
    removeAll(next);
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
