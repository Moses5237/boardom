import { copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { readConfig } from './config.ts';

// Run by deploy/backup.sh and deploy/restore.sh:
//   node backup.ts save              a consistent copy while the server runs; prints its path
//   node backup.ts restore <file>    puts a copy back; the server must be stopped

const KEEP = 14;
const NAME = /^boardom-.*\.db$/;

function check(path: string): void {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const result = db.prepare('PRAGMA integrity_check').get()?.['integrity_check'];
    if (result !== 'ok') throw new Error(`${path} is damaged: ${String(result)}`);
  } finally {
    db.close();
  }
}

export function save(dataDir: string, now: Date): string {
  const dir = join(dataDir, 'backups');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const path = join(dir, `boardom-${now.toISOString().replace(/[:.]/g, '-')}.db`);
  // Under another name until it is whole and checked, so a stopped run leaves nothing to trust.
  const part = `${path}.part`;
  rmSync(part, { force: true });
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

/** The database being replaced is kept beside it. Returns its path, or null when there was none. */
export function restore(dataDir: string, from: string, now: Date): string | null {
  check(from);
  const live = join(dataDir, 'boardom.db');
  const next = `${live}.next`;
  copyFileSync(from, next);
  let kept: string | null = null;
  if (existsSync(live)) {
    // Folds the write-ahead log in, so the kept file is whole by itself. Fails if the server runs.
    const db = new DatabaseSync(live, { timeout: 2000 });
    try {
      db.exec('PRAGMA journal_mode = DELETE');
    } finally {
      db.close();
    }
    kept = join(dataDir, `boardom.db.before-restore-${now.toISOString().replace(/[:.]/g, '-')}`);
    copyFileSync(live, kept);
  }
  renameSync(next, live);
  return kept;
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const { dataDir } = readConfig(process.env);
  const [, , command, file] = process.argv;
  if (command === 'save') console.log(save(dataDir, new Date()));
  else if (command === 'restore' && file)
    console.log(`replaced database kept at: ${restore(dataDir, file, new Date())}`);
  else throw new Error('usage: backup.ts save | restore <file>');
}
