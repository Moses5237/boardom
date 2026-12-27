import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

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
  // Not just the first output: a line can come before the server listens.
  let log = '';
  for await (const chunk of child.stdout.iterator({ destroyOnReturn: false })) {
    log += String(chunk);
    if (log.includes('Server listening')) break;
  }
  child.stdout.resume();
  assert.equal((await fetch(`http://127.0.0.1:${port}/api/health`)).status, 200);
  child.kill('SIGTERM');
  assert.deepEqual(await once(child, 'exit'), [0, null]);
  assert.equal(existsSync(join(dir, 'boardom.db-wal')), false, 'a clean close removes the WAL file');
});
