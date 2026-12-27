import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export type Db = DatabaseSync;

/** The schema, as ordered steps. Append only: a step that has shipped is never edited. */
export const MIGRATIONS: readonly string[] = [];

/** How long a write waits for another process's write before it fails. */
const BUSY_TIMEOUT_MS = 5000;

export function openDb(path: string, migrations = MIGRATIONS): Db {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  // Foreign keys stay off until the schema is up to date: rebuilding a table drops the old one, and
  // with them on that would delete every row pointing at it. They can't be switched off inside a step.
  const db = new DatabaseSync(path, { timeout: BUSY_TIMEOUT_MS, enableForeignKeyConstraints: false });
  try {
    db.exec('PRAGMA journal_mode = WAL');
    migrate(db, migrations);
    db.exec('PRAGMA foreign_keys = ON');
  } catch (e) {
    db.close();
    throw e;
  }
  return db;
}

export function schemaVersion(db: Db): number {
  return Number(db.prepare('PRAGMA user_version').get()?.['user_version']);
}

export function migrate(db: Db, migrations: readonly string[]): void {
  const from = schemaVersion(db);
  // An older build must stop here rather than run on a schema it doesn't know.
  if (from > migrations.length) {
    throw new Error(
      `Database is at version ${from}, this build knows ${migrations.length}: ` +
        'deploy a newer build, or restore the backup from before the upgrade.',
    );
  }
  for (const [i, sql] of migrations.entries()) {
    const step = i + 1;
    if (step <= from) continue;
    tx(db, () => {
      // Read again under the write lock: another process may have run this step meanwhile.
      if (schemaVersion(db) >= step) return;
      db.exec(sql);
      const orphan = db.prepare('PRAGMA foreign_key_check').get();
      if (orphan) {
        throw new Error(`Migration step ${step} leaves rows in ${String(orphan['table'])} pointing at nothing`);
      }
      db.exec(`PRAGMA user_version = ${step}`);
    });
  }
}

/** Runs `fn` in one transaction: all of it is kept, or none. */
export function tx<T>(db: Db, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (e) {
    // A full disk can make SQLite roll back by itself; a second ROLLBACK would hide the real error.
    if (db.isTransaction) db.exec('ROLLBACK');
    throw e;
  }
}
