import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { setTimeout } from 'node:timers/promises';
import { buildApp, closeWithin } from '../src/app.ts';
import type { AppOptions } from '../src/app.ts';
import { readConfig } from '../src/config.ts';
import { openDb } from '../src/db.ts';

function setUp(t: TestContext, over: Partial<AppOptions> = {}, env: Record<string, string> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'boardom-app-'));
  mkdirSync(join(dir, 'web', 'assets'), { recursive: true });
  writeFileSync(join(dir, 'web', 'index.html'), '<title>Boardom</title>');
  writeFileSync(join(dir, 'web', 'assets', 'app-abc.js'), 'export {};');
  writeFileSync(join(dir, 'secret.txt'), 'secret');
  const config = readConfig({ BOARDOM_DATA_DIR: dir, BOARDOM_WEB_DIST: join(dir, 'web'), ...env });
  const db = openDb(':memory:');
  const app = buildApp({ config, db, freeBytes: () => Promise.resolve(1e12), ...over });
  t.after(async () => {
    app.server.closeAllConnections();
    await app.close();
    if (db.isOpen) db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return { app, db, config };
}

test('health is ok with the database open and room on the disk', async (t) => {
  const { app } = setUp(t);
  const res = await app.inject('/api/health');
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json(), { ok: true });
  assert.equal(res.headers['cache-control'], 'no-store');
});

test('health is 503 when the database is closed', async (t) => {
  const { app, db } = setUp(t);
  db.close();
  const res = await app.inject('/api/health');
  assert.equal(res.statusCode, 503);
  assert.equal(res.json<{ error: string }>().error, 'database');
});

test('health is 503 when the disk is nearly full', async (t) => {
  const { app } = setUp(t, { freeBytes: () => Promise.resolve(1024) });
  const res = await app.inject('/api/health');
  assert.equal(res.statusCode, 503);
  assert.equal(res.json<{ error: string }>().error, 'disk_low');
});

test('every failure has the one error shape and tells nothing about the inside', async (t) => {
  const { app, config } = setUp(t);
  app.get('/api/boom', () => {
    throw new Error('SELECT secret FROM users');
  });
  app.post('/api/echo', () => ({}));
  const post = (payload: string, type = 'application/json') =>
    app.inject({ method: 'POST', url: '/api/echo', payload, headers: { 'content-type': type, origin: config.origin } });
  const cases = [
    [await app.inject('/api/boom'), 500, 'internal'],
    [await app.inject('/api/nothing'), 404, 'not_found'],
    [await post('{bad'), 400, 'bad_request'],
    [await post(JSON.stringify('x'.repeat(70_000))), 413, 'too_large'],
    [await post('a=1', 'application/x-www-form-urlencoded'), 415, 'unsupported_type'],
  ] as const;
  for (const [res, status, code] of cases) {
    assert.equal(res.statusCode, status, code);
    const body = res.json<Record<string, string>>();
    assert.deepEqual(Object.keys(body).sort(), ['error', 'message']);
    assert.equal(body['error'], code);
    assert.doesNotMatch(res.body, /SELECT|stack/);
  }
});

test('a page address gets the web app; a missing file or API route is a 404', async (t) => {
  const { app } = setUp(t);
  for (const url of ['/', '/boards/123?card=4']) {
    const res = await app.inject(url);
    assert.equal(res.statusCode, 200, url);
    assert.match(res.body, /<title>Boardom/);
    assert.equal(res.headers['cache-control'], 'no-cache');
  }
  const asset = await app.inject('/assets/app-abc.js');
  assert.match(String(asset.headers['cache-control']), /immutable/);
  for (const url of ['/assets/old.js', '/favicon.ico', '/api']) {
    assert.equal((await app.inject(url)).statusCode, 404, url);
  }
  assert.equal((await app.inject({ method: 'HEAD', url: '/boards/123' })).statusCode, 200);
});

test('a path cannot climb out of the web folder', async (t) => {
  const { app } = setUp(t);
  for (const url of ['/../secret.txt', '/%2e%2e/secret.txt', '/..%2fsecret.txt', '/assets/..%5c..%5csecret.txt']) {
    assert.doesNotMatch((await app.inject(url)).body, /^secret/, url);
  }
});

test('every answer carries the security headers; HSTS only over HTTPS', async (t) => {
  const { app } = setUp(t);
  for (const url of ['/', '/api/health', '/api/nothing', '/assets/app-abc.js']) {
    const { headers } = await app.inject(url);
    assert.match(String(headers['content-security-policy']), /default-src 'self'.*frame-ancestors 'none'/, url);
    assert.equal(headers['x-content-type-options'], 'nosniff', url);
    assert.equal(headers['strict-transport-security'], undefined, url);
  }
  const { app: https } = setUp(
    t,
    {},
    {
      BOARDOM_HTTPS: 'true',
      BOARDOM_ORIGIN: 'https://boardom.example',
      BOARDOM_TOKEN_SECRET: Buffer.alloc(32, 7).toString('base64url'),
    },
  );
  assert.match(String((await https.inject('/')).headers['strict-transport-security']), /max-age=31536000/);
});

/** The app on a real port, for what inject() can't show: raw requests and stalled connections. */
async function listen(t: TestContext) {
  const made = setUp(t);
  made.app.post('/api/echo', () => ({}));
  await made.app.listen({ host: '127.0.0.1', port: 0 });
  const { port } = made.app.server.address() as AddressInfo;
  return { ...made, port };
}

/** Sends `text` as it is and gives back everything the server answers. */
async function raw(port: number, text: string): Promise<string> {
  const socket = connect(port, '127.0.0.1');
  socket.write(text);
  let answer = '';
  for await (const chunk of socket) answer += String(chunk);
  return answer;
}

test('a request too broken to route still gets the one error shape and the security headers', async (t) => {
  const { port } = await listen(t);
  const cases = [
    ['GET /%zz HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n', 400, 'bad_request'],
    ['NOT HTTP\r\n\r\n', 400, 'bad_request'],
    ['GET / HTTP/1.1\r\nConnection: close\r\n\r\n', 400, 'bad_request'],
    ['GET / HTTP/1.1\r\nHost: x\r\nExpect: magic\r\nConnection: close\r\n\r\n', 417, 'bad_expectation'],
    [`GET / HTTP/1.1\r\nHost: x\r\nX-Big: ${'a'.repeat(20_000)}\r\n\r\n`, 431, 'too_large'],
  ] as const;
  for (const [text, status, code] of cases) {
    const answer = await raw(port, text);
    const what = text.slice(0, 60);
    assert.match(answer, new RegExp(`^HTTP/1\\.1 ${status} `), what);
    assert.match(answer, /content-security-policy: default-src 'self'/i, what);
    const body = JSON.parse(answer.split('\r\n\r\n')[1] ?? '') as Record<string, string>;
    assert.deepEqual(Object.keys(body).sort(), ['error', 'message'], what);
    assert.equal(body['error'], code, what);
  }
});

test('a request that is too slow is told so, and its connection is let go', async (t) => {
  const { app } = setUp(t);
  app.server.requestTimeout = 300;
  app.server.headersTimeout = 300;
  await app.ready();
  // Node looks for slow requests on this timer, set when listening starts; 30 seconds by default.
  Object.assign(app.server, { connectionsCheckingInterval: 100 });
  await app.listen({ host: '127.0.0.1', port: 0 });
  const { port } = app.server.address() as AddressInfo;
  // Keeps its own side open, as a hostile client would.
  const socket = connect({ port, host: '127.0.0.1', allowHalfOpen: true });
  socket.on('error', () => undefined);
  t.after(() => socket.destroy());
  socket.write('GET / HTTP/1.1\r\nHost: x\r\n');
  let answer = '';
  socket.on('data', (chunk) => (answer += String(chunk)));
  const connections = () =>
    new Promise<number>((resolve, reject) => {
      app.server.getConnections((err, n) => {
        if (err) reject(err);
        else resolve(n);
      });
    });
  await once(socket, 'end');
  assert.match(answer, /^HTTP\/1\.1 408 [^]*"error":"too_slow"/);
  await setTimeout(300);
  assert.equal(await connections(), 0);
});

test('a request that stalls cannot hold up stopping', async (t) => {
  const { app, port } = await listen(t);
  const socket = connect(port, '127.0.0.1');
  socket.on('error', () => undefined);
  t.after(() => socket.destroy());
  socket.write(
    'POST /api/echo HTTP/1.1\r\nHost: x\r\nOrigin: http://localhost:5174\r\nContent-Type: application/json\r\nContent-Length: 50\r\n\r\n{',
  );
  await once(app.server, 'request');
  const started = Date.now();
  await closeWithin(app, 200);
  assert.ok(Date.now() - started < 3000);
});

test('a request may take 30 seconds to arrive, no longer', (t) => {
  assert.equal(setUp(t).app.server.requestTimeout, 30_000);
});

test('the log holds no query, header, address or picture', async (t) => {
  const lines: string[] = [];
  const { app } = setUp(t, { logStream: { write: (line) => lines.push(line) } });
  await app.inject({
    url: '/api/health?token=in-query',
    headers: { authorization: 'Bearer in-header', cookie: 'c=in-cookie' },
    remoteAddress: '203.0.113.9',
  });
  // Its id is all it takes to open a picture.
  await app.inject({ url: '/api/pictures/in-picture' });
  const log = lines.join('');
  assert.match(log, /"path":"\/api\/health"/);
  assert.doesNotMatch(log, /in-query|in-picture|in-header|in-cookie|203\.0\.113\.9/);
});

test('a web folder that was asked for but holds no build stops the start', (t) => {
  assert.throws(
    () => setUp(t, {}, { BOARDOM_WEB_DIST: join(tmpdir(), 'no-such-build') }),
    /BOARDOM_WEB_DIST has no index\.html/,
  );
});
