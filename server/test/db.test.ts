import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { setTimeout } from 'node:timers/promises';
import { MIGRATIONS, openDb, schemaVersion, tx } from '../src/db.ts';

function dbPath(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), 'boardom-db-'));
  t.after(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  return join(dir, 'boardom.db');
}

const ONE = 'CREATE TABLE a (id INTEGER PRIMARY KEY, name TEXT);';
const TWO = "ALTER TABLE a ADD COLUMN colour TEXT NOT NULL DEFAULT 'red';";

test('the build opens a new database at its own version, with foreign keys on', (t) => {
  const db = openDb(dbPath(t));
  assert.equal(schemaVersion(db), MIGRATIONS.length);
  assert.equal(db.prepare('PRAGMA foreign_keys').get()?.['foreign_keys'], 1);
  assert.equal(db.prepare('PRAGMA journal_mode').get()?.['journal_mode'], 'wal');
  db.close();
});

test('opening again runs only the new steps and keeps the data', (t) => {
  const path = dbPath(t);
  const v1 = openDb(path, [ONE]);
  v1.exec("INSERT INTO a (name) VALUES ('kept')");
  v1.close();
  const v2 = openDb(path, [ONE, TWO]);
  assert.equal(schemaVersion(v2), 2);
  assert.deepEqual({ ...v2.prepare('SELECT name, colour FROM a').get() }, { name: 'kept', colour: 'red' });
  v2.close();
});

test('a step that fails halfway leaves the old version and none of its changes', (t) => {
  const path = dbPath(t);
  openDb(path, [ONE]).close();
  assert.throws(
    () => openDb(path, [ONE, 'CREATE TABLE b (id INTEGER); CREATE TABLE a (id INTEGER);']),
    /already exists/,
  );
  const db = openDb(path, [ONE]);
  assert.equal(schemaVersion(db), 1);
  assert.equal(db.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'b'").get(), undefined);
  db.close();
});

test('a database newer than the build is refused', (t) => {
  const path = dbPath(t);
  openDb(path, [ONE, TWO]).close();
  assert.throws(() => openDb(path, [ONE]), /Database is at version 2, this build knows 1/);
});

test('a transaction that throws keeps nothing', () => {
  const db = openDb(':memory:', [ONE]);
  assert.throws(() => {
    tx(db, () => {
      db.exec("INSERT INTO a (name) VALUES ('lost')");
      throw new Error('stop');
    });
  }, /stop/);
  assert.equal(db.prepare('SELECT count(*) AS n FROM a').get()?.['n'], 0);
  db.close();
});

const PARENT_CHILD = `
  CREATE TABLE parent (id INTEGER PRIMARY KEY);
  CREATE TABLE child (id INTEGER PRIMARY KEY, parent_id INTEGER NOT NULL REFERENCES parent(id) ON DELETE CASCADE);
  INSERT INTO parent VALUES (1);
  INSERT INTO child VALUES (1, 1), (2, 1);
`;

test('a step that rebuilds a table keeps the rows that point at it', (t) => {
  const rebuild = `
    CREATE TABLE parent_new (id INTEGER PRIMARY KEY, title TEXT);
    INSERT INTO parent_new (id) SELECT id FROM parent;
    DROP TABLE parent;
    ALTER TABLE parent_new RENAME TO parent;
  `;
  const db = openDb(dbPath(t), [PARENT_CHILD, rebuild]);
  assert.equal(db.prepare('SELECT count(*) AS n FROM child').get()?.['n'], 2);
  assert.throws(() => {
    db.exec('INSERT INTO child VALUES (3, 99)');
  }, /FOREIGN KEY/);
  db.close();
});

test('a step that leaves a row pointing at nothing is undone', (t) => {
  const path = dbPath(t);
  assert.throws(
    () => openDb(path, [PARENT_CHILD, 'DELETE FROM parent;']),
    /step 2 leaves rows in child pointing at nothing/,
  );
  const db = openDb(path, [PARENT_CHILD]);
  assert.equal(db.prepare('SELECT count(*) AS n FROM parent').get()?.['n'], 1);
  db.close();
});

test('a second process starting at the same moment does not run a step twice', async (t) => {
  const path = dbPath(t);
  openDb(path, ['CREATE TABLE n (v INTEGER); INSERT INTO n VALUES (0);']).close();
  // Holds the write lock, so both processes have read the old version before either can go on.
  const holder = new DatabaseSync(path);
  holder.exec('BEGIN IMMEDIATE');
  const code = `
    import { openDb } from ${JSON.stringify(new URL('../src/db.ts', import.meta.url).href)};
    process.stdout.write('ready');
    openDb(process.argv[1], ['', 'UPDATE n SET v = v + 1;']).close();
  `;
  const children = [1, 2].map(() =>
    spawn(process.execPath, ['--disable-warning=ExperimentalWarning', '--input-type=module', '-e', code, path], {
      stdio: ['ignore', 'pipe', 'inherit'],
    }),
  );
  const exits = children.map((c) => once(c, 'exit'));
  await Promise.all(children.map((c) => once(c.stdout, 'data')));
  await setTimeout(500);
  holder.exec('COMMIT');
  holder.close();
  assert.deepEqual(await Promise.all(exits), [
    [0, null],
    [0, null],
  ]);
  const db = new DatabaseSync(path);
  assert.equal(db.prepare('SELECT v FROM n').get()?.['v'], 1);
  db.close();
});

test('an older build stops when a newer one upgrades the database while it waits', async (t) => {
  const path = dbPath(t);
  openDb(path, [ONE]).close();
  const holder = new DatabaseSync(path);
  holder.exec('BEGIN IMMEDIATE');
  const code = `
    import { openDb } from ${JSON.stringify(new URL('../src/db.ts', import.meta.url).href)};
    process.stdout.write('ready');
    openDb(process.argv[1], ['', '']);
  `;
  const child = spawn(
    process.execPath,
    ['--disable-warning=ExperimentalWarning', '--input-type=module', '-e', code, path],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );
  let errors = '';
  child.stderr.on('data', (chunk) => (errors += String(chunk)));
  const exit = once(child, 'close');
  await once(child.stdout, 'data');
  await setTimeout(500);
  holder.exec('PRAGMA user_version = 3; COMMIT');
  holder.close();
  assert.deepEqual(await exit, [1, null]);
  assert.match(errors, /Database is at version 3, this build knows 2/);
});
