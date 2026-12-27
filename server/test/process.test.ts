import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { Description } from '../../shared/src/api.ts';
import { readConfig } from '../src/config.ts';
import { openDb, tx } from '../src/db.ts';
import { startSession } from '../src/sessions.ts';

const INDEX = fileURLToPath(new URL('../src/index.ts', import.meta.url));
const ARGS = ['--disable-warning=ExperimentalWarning', INDEX];

async function freePort(): Promise<number> {
  const s = createServer().listen(0, '127.0.0.1');
  await once(s, 'listening');
  const { port } = s.address() as AddressInfo;
  s.close();
  await once(s, 'close');
  return port;
}

/** Not just the first output: a line can come before the server listens. */
async function listening(stdout: Readable): Promise<void> {
  let log = '';
  for await (const chunk of stdout.iterator({ destroyOnReturn: false })) {
    log += String(chunk);
    if (log.includes('Server listening')) break;
  }
  stdout.resume();
}

test('a bad setting stops the real server, naming the variable', () => {
  const r = spawnSync(process.execPath, ARGS, { env: { ...process.env, BOARDOM_PORT: 'http' }, encoding: 'utf8' });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /BOARDOM_PORT must be a port number/);
});

test('a start refused for a missing web build leaves the database alone', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'boardom-proc-'));
  t.after(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  const env = { ...process.env, BOARDOM_DATA_DIR: dir, BOARDOM_WEB_DIST: join(dir, 'none') };
  const r = spawnSync(process.execPath, ARGS, { env, encoding: 'utf8', timeout: 10_000 });
  assert.match(r.stderr, /BOARDOM_WEB_DIST has no index\.html/);
  assert.equal(existsSync(join(dir, 'boardom.db')), false);
});

// Windows has no SIGTERM to catch: kill() there ends the process at once.
test('SIGTERM closes the database and exits 0', { skip: process.platform === 'win32' }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'boardom-proc-'));
  const port = await freePort();
  const child = spawn(process.execPath, ARGS, {
    env: { ...process.env, BOARDOM_PORT: String(port), BOARDOM_DATA_DIR: dir },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  t.after(() => {
    child.kill('SIGKILL');
    rmSync(dir, { recursive: true, force: true });
  });
  await listening(child.stdout);
  assert.equal((await fetch(`http://127.0.0.1:${port}/api/health`)).status, 200);
  child.kill('SIGTERM');
  assert.deepEqual(await once(child, 'exit'), [0, null]);
  assert.equal(existsSync(join(dir, 'boardom.db-wal')), false, 'a clean close removes the WAL file');
});

test('a server killed while it saves keeps every save it had answered, and nothing by half', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'boardom-proc-'));
  t.after(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  const file = join(dir, 'boardom.db');
  const env = { BOARDOM_TOKEN_SECRET: randomBytes(32).toString('base64url') };
  const card = '00000000-0000-4000-8000-000000000001';
  let db = openDb(file);
  db.exec(`INSERT INTO users VALUES ('u', 'ada@example.org', 'Ada', 'h', 0); INSERT INTO boards VALUES ('b', 'B', 0);
    INSERT INTO board_members VALUES ('b', 'u', 'owner'); INSERT INTO lists VALUES ('l', 'b', 'L', 0);
    INSERT INTO cards (id, list_id, title, position, created_at) VALUES ('${card}', 'l', 'C', 0, 0)`);
  const user = { id: 'u', email: 'ada@example.org', name: 'Ada' };
  const now = Date.now();
  const issued = tx(db, () => startSession(db, readConfig(env).secret, user, now));
  db.close();

  const port = await freePort();
  const child = spawn(process.execPath, ARGS, {
    env: { ...process.env, ...env, BOARDOM_PORT: String(port), BOARDOM_DATA_DIR: dir },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  t.after(() => child.kill('SIGKILL'));
  await listening(child.stdout);

  // Long enough to fill many pages of the file; each is one letter all through.
  const textOf = (n: number) => String.fromCharCode(97 + (n % 26)).repeat(20_000);
  let answered = 0;
  const exited = once(child, 'exit');
  try {
    for (;;) {
      // By then the next ones are on their way.
      if (answered === 20) setTimeout(() => child.kill('SIGKILL'), 5);
      const res = await fetch(`http://127.0.0.1:${port}/api/cards/${card}/description`, {
        method: 'PUT',
        headers: {
          'content-type': 'application/json',
          origin: 'http://localhost:5174',
          authorization: `Bearer ${issued.session.accessToken}`,
        },
        body: JSON.stringify({ description: textOf(answered + 1), revision: answered } satisfies Description),
      });
      if (!res.ok) assert.fail(await res.text());
      answered = ((await res.json()) as Description).revision;
    }
  } catch (err) {
    // The connection breaks when the server is killed.
    if (err instanceof assert.AssertionError) throw err;
  }
  await exited;
  assert.ok(answered >= 20, 'it was killed too early');
  db = openDb(file);
  const kept = db.prepare('SELECT description, revision FROM cards').get() as unknown as Description;
  assert.equal(db.prepare('PRAGMA integrity_check').get()?.['integrity_check'], 'ok');
  db.close();
  // One more may have been saved, with its answer lost.
  assert.ok(kept.revision === answered || kept.revision === answered + 1, `${kept.revision} of ${answered}`);
  assert.equal(kept.description, textOf(kept.revision));
});
