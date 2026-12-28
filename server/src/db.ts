import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export type Db = DatabaseSync;

/** The schema, as ordered steps. Append only: a step that has shipped is never edited. */
export const MIGRATIONS: readonly string[] = [
  // 1: accounts
  `
  CREATE TABLE users (
    id            TEXT PRIMARY KEY,
    email         TEXT NOT NULL UNIQUE CHECK (email = lower(email)),
    name          TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    created_at    INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE sessions (
    id         TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    ended_at   INTEGER
  ) STRICT;
  CREATE INDEX sessions_user ON sessions(user_id);
  CREATE TABLE refresh_tokens (
    token_hash TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL,
    rotated_at INTEGER,
    spent_at   INTEGER
  ) STRICT;
  CREATE INDEX refresh_tokens_session ON refresh_tokens(session_id);
  CREATE TABLE email_codes (
    id            TEXT PRIMARY KEY,
    purpose       TEXT NOT NULL CHECK (purpose IN ('signup', 'reset')),
    email         TEXT NOT NULL,
    name          TEXT,
    password_hash TEXT,
    code_hash     TEXT NOT NULL,
    expires_at    INTEGER NOT NULL,
    tries         INTEGER NOT NULL DEFAULT 0
  ) STRICT;
  CREATE INDEX email_codes_email ON email_codes(email);
  CREATE TABLE rate_limits (
    key      TEXT PRIMARY KEY,
    count    INTEGER NOT NULL,
    reset_at INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE login_failures (
    key           TEXT PRIMARY KEY,
    count         INTEGER NOT NULL,
    blocked_until INTEGER NOT NULL,
    last_at       INTEGER NOT NULL
  ) STRICT;
  `,
  // 2: boards, lists and cards
  `
  CREATE TABLE boards (
    id         TEXT PRIMARY KEY,
    title      TEXT NOT NULL,
    created_at INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE board_members (
    board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
    user_id  TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role     TEXT NOT NULL CHECK (role IN ('owner', 'editor', 'viewer')),
    PRIMARY KEY (board_id, user_id)
  ) STRICT;
  CREATE INDEX board_members_user ON board_members(user_id);
  CREATE TABLE lists (
    id       TEXT PRIMARY KEY,
    board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
    title    TEXT NOT NULL,
    position INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX lists_board ON lists(board_id, position);
  CREATE TABLE cards (
    id         TEXT PRIMARY KEY,
    list_id    TEXT NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
    title      TEXT NOT NULL,
    status     TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'working', 'done')),
    position   INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX cards_list ON cards(list_id, position);
  `,
  // 3: what a card says: description, due date, labels and checklist
  `
  ALTER TABLE cards ADD COLUMN description TEXT NOT NULL DEFAULT '';
  ALTER TABLE cards ADD COLUMN revision INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE cards ADD COLUMN due TEXT CHECK (due IS NULL OR due IS date(due));
  CREATE TABLE labels (
    id         TEXT PRIMARY KEY,
    board_id   TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
    name       TEXT NOT NULL,
    colour     TEXT NOT NULL CHECK (
      colour IN ('red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'grey')
    ),
    created_at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX labels_board ON labels(board_id);
  CREATE TABLE card_labels (
    card_id  TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    label_id TEXT NOT NULL REFERENCES labels(id) ON DELETE CASCADE,
    PRIMARY KEY (card_id, label_id)
  ) STRICT, WITHOUT ROWID;
  CREATE INDEX card_labels_label ON card_labels(label_id);
  CREATE TABLE checklist_items (
    id       TEXT PRIMARY KEY,
    card_id  TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    title    TEXT NOT NULL,
    done     INTEGER NOT NULL DEFAULT 0 CHECK (done IN (0, 1)),
    position INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX checklist_items_card ON checklist_items(card_id, position);
  `,
  // 4: invites. Declining and cancelling delete the row. An accepted one stays until it expires, so that
  // accepting again after a lost answer gives the same answer.
  `
  CREATE TABLE invites (
    id         TEXT PRIMARY KEY,
    board_id   TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
    email      TEXT NOT NULL CHECK (email = lower(email)),
    role       TEXT NOT NULL CHECK (role IN ('editor', 'viewer')),
    inviter_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    accepted   INTEGER NOT NULL DEFAULT 0 CHECK (accepted IN (0, 1)),
    UNIQUE (board_id, email)
  ) STRICT;
  CREATE INDEX invites_email ON invites(email);
  CREATE INDEX invites_inviter ON invites(inviter_id);
  `,
  // 5: who is on a card, comments, and news for people. A comment outlives its writer's account.
  `
  CREATE TABLE card_assignees (
    card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    PRIMARY KEY (card_id, user_id)
  ) STRICT, WITHOUT ROWID;
  CREATE INDEX card_assignees_user ON card_assignees(user_id);
  CREATE TABLE comments (
    id         TEXT PRIMARY KEY,
    card_id    TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    user_id    TEXT REFERENCES users(id) ON DELETE SET NULL,
    text       TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    edited     INTEGER NOT NULL DEFAULT 0 CHECK (edited IN (0, 1))
  ) STRICT;
  CREATE INDEX comments_card ON comments(card_id, created_at, id);
  CREATE INDEX comments_user ON comments(user_id);
  CREATE TABLE notices (
    id         TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind       TEXT NOT NULL CHECK (kind IN ('joined', 'declined', 'role', 'removed', 'assigned', 'comment')),
    actor_id   TEXT REFERENCES users(id) ON DELETE SET NULL,
    board_id   TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
    card_id    TEXT REFERENCES cards(id) ON DELETE CASCADE,
    about      TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    read       INTEGER NOT NULL DEFAULT 0 CHECK (read IN (0, 1))
  ) STRICT;
  CREATE INDEX notices_user ON notices(user_id, created_at);
  CREATE INDEX notices_actor ON notices(actor_id);
  CREATE INDEX notices_board ON notices(board_id);
  CREATE INDEX notices_card ON notices(card_id);
  `,
  // 6: a picture and a status for people
  `
  ALTER TABLE users ADD COLUMN about TEXT NOT NULL DEFAULT '';
  CREATE TABLE pictures (
    id      TEXT PRIMARY KEY,
    user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    data    BLOB NOT NULL
  ) STRICT;
  `,
  // 7: the status is one of three, not a line of text
  `
  ALTER TABLE users DROP COLUMN about;
  ALTER TABLE users ADD COLUMN presence TEXT NOT NULL DEFAULT 'online' CHECK (presence IN ('online', 'away', 'busy'));
  `,
];

/** How long a write waits for another process's write before it fails. */
const BUSY_TIMEOUT_MS = 5000;

export function openDb(path: string, migrations = MIGRATIONS): Db {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  // Foreign keys stay off until the schema is up to date: rebuilding a table drops the old one, and
  // with them on that would delete every row pointing at it. They can't be switched off inside a step.
  const db = new DatabaseSync(path, { timeout: BUSY_TIMEOUT_MS, enableForeignKeyConstraints: false });
  try {
    // Two processes making the same new file at once can fail here ("database is locked"). There is
    // one server, and starting it again is enough.
    db.exec('PRAGMA journal_mode = WAL');
    // What is deleted is written over, not only marked as free.
    db.exec('PRAGMA secure_delete = ON');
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
  refuseNewer(from, migrations.length);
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
  // Again at the end: a newer build may have gone further while this one waited.
  refuseNewer(schemaVersion(db), migrations.length);
}

/** An older build must stop rather than run on a schema it doesn't know. */
function refuseNewer(version: number, known: number): void {
  if (version > known) {
    throw new Error(
      `Database is at version ${version}, this build knows ${known}: ` +
        'deploy a newer build, or restore the backup from before the upgrade.',
    );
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
