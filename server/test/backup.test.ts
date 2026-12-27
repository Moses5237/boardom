import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { restore, save } from '../src/backup.ts';
import { openDb } from '../src/db.ts';
import type { Db } from '../src/db.ts';

function dataDir(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), 'boardom-backup-'));
  t.after(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

const addUser = (db: Db, id: string) =>
  db.prepare("INSERT INTO users VALUES (?, ?, 'N', 'h', 0)").run(id, `${id}@example.org`);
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
