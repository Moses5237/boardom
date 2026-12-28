import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { restore, save } from '../src/backup.ts';
import { startSession } from '../src/sessions.ts';
import { MIGRATIONS, openDb } from '../src/db.ts';
import type { Db } from '../src/db.ts';

function dataDir(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), 'boardom-backup-'));
  t.after(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

const addUser = (db: Db, id: string) =>
  db
    .prepare("INSERT INTO users (id, email, name, password_hash, created_at) VALUES (?, ?, 'N', 'h', 0)")
    .run(id, `${id}@example.org`);
const users = (db: Db) =>
  db
    .prepare('SELECT id FROM users ORDER BY id')
    .all()
    .map((r) => r['id']);
const at = (day: number) => new Date(Date.UTC(2027, 0, day));

test('a backup made while the server writes is put back, and the replaced database is kept', (t) => {
  const dir = dataDir(t);
  let db = openDb(join(dir, 'boardom.db'));
  addUser(db, 'a');
  const file = save(dir, at(1));
  addUser(db, 'b');
  assert.throws(() => restore(dir, file, at(2)), /locked/, 'not while the server has it open');
  assert.deepEqual(users(db), ['a', 'b']);
  db.close();

  const kept = restore(dir, file, at(3));
  db = openDb(join(dir, 'boardom.db'));
  assert.deepEqual(users(db), ['a']);
  db.close();
  assert.ok(kept);
  db = openDb(kept);
  assert.deepEqual(users(db), ['a', 'b']);
  db.close();
});

test('a damaged backup is refused and the database left as it was', (t) => {
  const dir = dataDir(t);
  const live = join(dir, 'boardom.db');
  let db = openDb(live);
  addUser(db, 'a');
  db.close();
  const bad = join(dir, 'bad.db');
  writeFileSync(bad, 'this is not a database, only some text that is long enough to look at');
  assert.throws(() => restore(dir, bad, at(1)));
  assert.throws(() => restore(dir, join(dir, 'missing.db'), at(1)));
  db = openDb(live);
  assert.deepEqual(users(db), ['a']);
  db.close();
});

test('the newest 14 backups are kept, and no other file is touched', (t) => {
  const dir = dataDir(t);
  openDb(join(dir, 'boardom.db')).close();
  save(dir, at(1));
  writeFileSync(join(dir, 'backups', 'note.txt'), '');
  for (let day = 2; day <= 16; day++) save(dir, at(day));
  const names = readdirSync(join(dir, 'backups')).sort();
  assert.equal(names.length, 15);
  assert.match(names[0] ?? '', /^boardom-2027-01-03/);
  assert.equal(names.at(-1), 'note.txt');
});

test('a damaged live database is set aside as it is, and the backup takes its place', (t) => {
  const dir = dataDir(t);
  const live = join(dir, 'boardom.db');
  let db = openDb(live);
  addUser(db, 'a');
  db.close();
  const file = save(dir, at(1));
  writeFileSync(live, 'garbage '.repeat(1000));
  const kept = restore(dir, file, at(2));
  assert.ok(kept);
  assert.match(readFileSync(kept, 'utf8'), /^garbage /);
  db = openDb(live);
  assert.deepEqual(users(db), ['a']);
  db.close();
});

test('a write-ahead log left behind is not played into the restored database', (t) => {
  const dir = dataDir(t);
  const live = join(dir, 'boardom.db');
  let db = openDb(live);
  addUser(db, 'old');
  const file = save(dir, at(1));
  addUser(db, 'new');
  copyFileSync(`${live}-wal`, join(dir, 'wal'));
  db.close();
  rmSync(live);
  copyFileSync(join(dir, 'wal'), `${live}-wal`);
  restore(dir, file, at(2));
  db = openDb(live);
  assert.deepEqual(users(db), ['old']);
  db.close();
});

test('only a backup this build can open is put back', (t) => {
  const dir = dataDir(t);
  const live = join(dir, 'boardom.db');
  openDb(live).close();
  const empty = join(dir, 'empty.db');
  writeFileSync(empty, '');
  assert.throws(() => restore(dir, empty, at(1)), /not a Boardom backup/);
  const newer = join(dir, 'newer.db');
  openDb(newer, [...MIGRATIONS, 'CREATE TABLE later (id TEXT)']).close();
  assert.throws(() => restore(dir, newer, at(1)), /newer build/);
  assert.equal(existsSync(`${live}.next`), false);
});

test('a restored database logs everyone out and forgets its codes', (t) => {
  const dir = dataDir(t);
  const live = join(dir, 'boardom.db');
  let db = openDb(live);
  addUser(db, 'a');
  startSession(db, Buffer.alloc(32), 'a', 0);
  db.exec("INSERT INTO email_codes VALUES ('i', 'reset', 'a@example.org', NULL, NULL, 'h', 9e15, 0)");
  db.close();
  restore(dir, save(dir, at(1)), at(2));
  db = openDb(live);
  assert.equal(db.prepare('SELECT count(*) AS n FROM sessions WHERE ended_at IS NULL').get()?.['n'], 0);
  assert.equal(db.prepare('SELECT count(*) AS n FROM email_codes').get()?.['n'], 0);
  db.close();
});

test('what an interrupted backup left is cleared by the next', (t) => {
  const dir = dataDir(t);
  openDb(join(dir, 'boardom.db')).close();
  save(dir, at(1));
  const left = join(dir, 'backups', 'boardom-2027-01-01T05-00-00-000Z.db.part');
  writeFileSync(left, 'half');
  save(dir, at(2));
  assert.equal(existsSync(left), false);
});

test('a damaged database and the log beside it are both kept exactly as they were', (t) => {
  const dir = dataDir(t);
  const live = join(dir, 'boardom.db');
  let db = openDb(live);
  addUser(db, 'old');
  const file = save(dir, at(1));
  addUser(db, 'new');
  copyFileSync(`${live}-wal`, join(dir, 'wal'));
  db.close();
  copyFileSync(join(dir, 'wal'), `${live}-wal`);
  writeFileSync(live, '');
  const kept = restore(dir, file, at(2));
  assert.ok(kept);
  assert.equal(readFileSync(kept).length, 0);
  assert.deepEqual(readFileSync(`${kept}-wal`), readFileSync(join(dir, 'wal')));
  db = openDb(live);
  assert.deepEqual(users(db), ['old']);
  db.close();
});

test('a rollback journal left behind is set aside too, and a refused restore leaves no copies', (t) => {
  const dir = dataDir(t);
  const live = join(dir, 'boardom.db');
  const db = openDb(live);
  const file = save(dir, at(1));
  const before = readdirSync(dir).sort();
  assert.throws(() => restore(dir, file, at(2)), /locked/);
  assert.deepEqual(readdirSync(dir).sort(), before);
  db.close();
  rmSync(live);
  writeFileSync(`${live}-journal`, 'left behind');
  const kept = restore(dir, file, at(3));
  assert.equal(existsSync(`${live}-journal`), false);
  assert.equal(readFileSync(`${String(kept)}-journal`, 'utf8'), 'left behind');
});

test('a kept database is put back with the rows that are only in its log', (t) => {
  const dir = dataDir(t);
  const live = join(dir, 'boardom.db');
  let db = openDb(live);
  addUser(db, 'old');
  const file = save(dir, at(1));
  addUser(db, 'new');
  // As a killed server leaves them.
  for (const part of ['', '-wal']) copyFileSync(live + part, join(dir, `killed${part}`));
  db.close();
  for (const part of ['', '-wal']) copyFileSync(join(dir, `killed${part}`), live + part);
  const kept = restore(dir, file, at(2));
  assert.ok(kept);
  restore(dir, kept, at(3));
  db = openDb(live);
  assert.deepEqual(users(db), ['new', 'old']);
  db.close();
  assert.deepEqual(
    readdirSync(dir).filter((name) => name.includes('.next')),
    [],
  );
});
