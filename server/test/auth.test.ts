import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import type { ApiError, CodeSent, Session } from '../../shared/src/api.ts';
import { buildApp } from '../src/app.ts';
import { makeCode } from '../src/codes.ts';
import { readConfig } from '../src/config.ts';
import { openDb } from '../src/db.ts';
import { DAY, HOUR, MINUTE } from '../src/limits.ts';
import type { Mail } from '../src/mails.ts';
import { hashPassword } from '../src/passwords.ts';
import { keepPurged, purge } from '../src/purge.ts';
import { refresh } from '../src/sessions.ts';

const ORIGIN = 'http://localhost:5174';
const PASSWORD = 'correct horse battery';
const ADA = { email: 'ada@example.org', password: PASSWORD, name: 'Ada' };

interface Reply<T> {
  status: number;
  body: T;
  headers: Record<string, unknown>;
}

/** A server with a clock that moves by hand, and browsers that keep cookies. */
function setUp(t: TestContext, env: Record<string, string> = {}) {
  const db = openDb(':memory:');
  const clock = { now: Date.UTC(2027, 0, 1) };
  const mails: { to: string; mail: Mail }[] = [];
  const lines: string[] = [];
  const app = buildApp({
    config: readConfig({ BOARDOM_SIGNUP: 'open', BOARDOM_TRUST_PROXY: 'true', ...env }),
    db,
    now: () => clock.now,
    logStream: { write: (line) => lines.push(line) },
    mailer: (to, mail) => {
      mails.push({ to, mail });
      return Promise.resolve();
    },
    hash: (password) => hashPassword(password, 2 ** 14),
  });
  t.after(async () => {
    await app.close();
    db.close();
  });

  function browser(ip = '198.51.100.1') {
    const jar = new Map<string, string>();
    const self = {
      jar,
      access: '',
      async post<T = ApiError>(url: string, body?: object, headers: Record<string, string> = {}): Promise<Reply<T>> {
        const res = await app.inject({
          method: 'POST',
          url: `/api/${url}`,
          ...(body && { payload: body }),
          headers: {
            origin: ORIGIN,
            'x-forwarded-for': ip,
            cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; '),
            'x-csrf-token': jar.get('__Host-boardom_csrf') ?? '',
            ...(self.access && { authorization: `Bearer ${self.access}` }),
            ...headers,
          },
        });
        for (const c of res.cookies) {
          if (c.value) jar.set(c.name, c.value);
          else jar.delete(c.name);
        }
        const parsed = (res.body ? res.json() : undefined) as T;
        const session = parsed as Partial<Session> | undefined;
        if (session?.accessToken) self.access = session.accessToken;
        return { status: res.statusCode, body: parsed, headers: res.headers };
      },
      async signUp(who = ADA) {
        const { body } = await self.post<CodeSent>('auth/signup', who);
        const res = await self.post<Session>('auth/confirm', { id: body.id, code: lastCode() });
        assert.equal(res.status, 200);
        return res.body;
      },
      /** Whether the access token still opens anything: a wrong current password is a 400, signed out a 401. */
      async signedIn() {
        const { status } = await self.post('account/password', { current: 'x', password: PASSWORD });
        return status !== 401;
      },
    };
    return self;
  }
  const lastCode = () => (/^\S+(?= is your)/.exec(mails.at(-1)?.mail.subject ?? '') ?? [''])[0];
  return { app, db, clock, mails, lines, browser, lastCode };
}

const wrong = (code: string) => (code === '000000' ? '000001' : '000000');

test('signing up takes the mailed code, and logs in', async (t) => {
  const { browser, mails, db } = setUp(t);
  const b = browser();
  const sent = await b.post<CodeSent>('auth/signup', { ...ADA, email: 'Ada@Example.org', name: ' Ada ' });
  assert.equal(sent.status, 202);
  assert.equal(mails[0]?.to, 'ada@example.org');
  assert.equal(db.prepare('SELECT count(*) AS n FROM users').get()?.['n'], 0, 'no account before the code');
  const code = /\d{6}/.exec(mails[0].mail.text)?.[0];
  const done = await b.post<Session>('auth/confirm', { id: sent.body.id, code });
  assert.equal(done.status, 200);
  assert.deepEqual(
    { ...done.body.user, id: '' },
    { id: '', email: 'ada@example.org', name: 'Ada', presence: 'online', picture: null },
  );
  assert.ok(await b.signedIn());
  assert.equal((await b.post('auth/confirm', { id: sent.body.id, code })).body.error, 'bad_code', 'only once');
});

test('the cookies are locked to this site, and script cannot read the session one', async (t) => {
  const { browser } = setUp(t);
  const b = browser();
  await b.signUp();
  const cookies = (await b.post('auth/refresh')).headers['set-cookie'] as string[];
  const session = cookies.find((c) => c.startsWith('__Host-boardom_session=')) ?? '';
  assert.match(session, /; Path=\/; Secure; SameSite=Strict; Max-Age=2592000; HttpOnly$/);
  assert.doesNotMatch(cookies.join('\n'), /domain=/i);
});

test('signing up, logging in and resetting answer the same with and without an account', async (t) => {
  const { browser, mails } = setUp(t);
  await browser().signUp();
  mails.length = 0;
  const b = browser('198.51.100.2');
  const shape = (r: Reply<unknown>) => [r.status, Object.keys(r.body as object)];
  const known = await b.post<CodeSent>('auth/signup', ADA);
  const unknown = await b.post<CodeSent>('auth/signup', { ...ADA, email: 'new@example.org' });
  assert.deepEqual(shape(known), shape(unknown));
  assert.match(mails[0]?.mail.subject ?? '', /already have/);
  assert.match(mails[1]?.mail.subject ?? '', /^\d{6} is your/);

  const guess = { code: '123456' };
  assert.deepEqual(
    (await b.post('auth/confirm', { id: known.body.id, ...guess })).body,
    (await b.post('auth/confirm', { id: unknown.body.id, code: wrong('') })).body,
  );
  const login = (email: string) => b.post('auth/login', { email, password: 'not the password' });
  const [a, z] = [await login('ada@example.org'), await login('nobody@example.org')];
  assert.deepEqual([a.status, a.body], [z.status, z.body]);

  mails.length = 0;
  const reset = (email: string) => b.post('auth/reset/request', { email });
  assert.deepEqual(shape(await reset('ada@example.org')), shape(await reset('nobody@example.org')));
  assert.deepEqual(
    mails.map((m) => m.to),
    ['ada@example.org'],
  );
});

test('an address with an account cannot be signed up again, even with the right code', async (t) => {
  const { browser, db, lastCode } = setUp(t);
  const [first, second] = [browser(), browser()];
  const one = await first.post<CodeSent>('auth/signup', ADA);
  const codeOne = lastCode();
  const two = await second.post<CodeSent>('auth/signup', { ...ADA, password: 'another long password' });
  const codeTwo = lastCode();
  assert.equal((await first.post('auth/confirm', { id: one.body.id, code: codeOne })).status, 200);
  assert.equal((await second.post('auth/confirm', { id: two.body.id, code: codeTwo })).body.error, 'bad_code');
  assert.equal(db.prepare('SELECT count(*) AS n FROM users').get()?.['n'], 1);
});

test("a code works only for the request it was made for, so nobody's password can be swapped in", async (t) => {
  const { browser, lastCode } = setUp(t);
  const [owner, thief] = [browser(), browser()];
  const theirs = await thief.post<CodeSent>('auth/signup', { ...ADA, password: 'the password of a thief' });
  const mine = await owner.post<CodeSent>('auth/signup', ADA);
  const code = lastCode();
  assert.equal((await thief.post('auth/confirm', { id: theirs.body.id, code })).body.error, 'bad_code');
  assert.equal((await owner.post('auth/confirm', { id: mine.body.id, code })).status, 200);
});

test('a code stops after 10 minutes, and after 5 wrong tries', async (t) => {
  const { browser, clock, lastCode } = setUp(t);
  const b = browser();
  const old = await b.post<CodeSent>('auth/signup', ADA);
  const oldCode = lastCode();
  clock.now += 10 * MINUTE;
  assert.equal((await b.post('auth/confirm', { id: old.body.id, code: oldCode })).body.error, 'bad_code');

  const { body } = await b.post<CodeSent>('auth/signup', ADA);
  const code = lastCode();
  for (let i = 0; i < 5; i++) await b.post('auth/confirm', { id: body.id, code: wrong(code) });
  assert.equal((await b.post('auth/confirm', { id: body.id, code })).body.error, 'bad_code');
});

test('a sign-up code cannot reset a password', async (t) => {
  const { browser, lastCode } = setUp(t);
  const b = browser();
  const { body } = await b.post<CodeSent>('auth/signup', ADA);
  const res = await b.post('auth/reset/confirm', { id: body.id, code: lastCode(), password: PASSWORD });
  assert.equal(res.body.error, 'bad_code');
});

test('a reset sets the password, ends every session and says so by mail', async (t) => {
  const { browser, mails, lastCode } = setUp(t);
  const [old, b] = [browser(), browser()];
  await old.signUp();
  const { body } = await b.post<CodeSent>('auth/reset/request', { email: ADA.email });
  const done = await b.post('auth/reset/confirm', { id: body.id, code: lastCode(), password: 'a brand new password' });
  assert.equal(done.status, 200);
  assert.equal(await old.signedIn(), false);
  assert.equal((await old.post('auth/refresh')).status, 401);
  assert.ok(await b.signedIn());
  assert.match(mails.at(-1)?.mail.subject ?? '', /password was changed/);
  assert.equal((await browser().post('auth/login', ADA)).body.error, 'bad_login');
  assert.equal((await browser().post('auth/login', { ...ADA, password: 'a brand new password' })).status, 200);
});

test('changing the password needs the current one and ends the other sessions only', async (t) => {
  const { browser } = setUp(t);
  const [here, there] = [browser(), browser()];
  await here.signUp();
  await there.post('auth/login', ADA);
  const change = (current: string) => here.post('account/password', { current, password: 'a brand new password' });
  assert.equal((await change('not it')).body.error, 'wrong_password');
  assert.ok(await there.signedIn());
  assert.equal((await change(PASSWORD)).status, 204);
  assert.ok(await here.signedIn());
  assert.equal(await there.signedIn(), false);
});

test('logging out ends this session at once; logging out everywhere ends them all', async (t) => {
  const { browser } = setUp(t);
  const [a, b, c] = [browser(), browser(), browser()];
  await a.signUp();
  await b.post('auth/login', ADA);
  await c.post('auth/login', ADA);
  assert.equal((await a.post('auth/logout')).status, 204);
  assert.equal(await a.signedIn(), false);
  assert.deepEqual([...a.jar.keys()], ['__Host-boardom_known']);
  assert.equal((await a.post('auth/logout')).status, 204, 'again is fine');
  assert.ok(await b.signedIn());
  assert.equal((await b.post('auth/logout-all')).status, 204);
  assert.equal(await b.signedIn(), false);
  assert.equal(await c.signedIn(), false);
});

test('an access token lasts 15 minutes, and a changed one is refused', async (t) => {
  const { browser, clock } = setUp(t);
  const b = browser();
  const { accessToken } = await b.signUp();
  const [id, expiry, signature] = accessToken.split('.');
  b.access = `${id}.${Number(expiry) + DAY}.${signature}`;
  assert.equal(await b.signedIn(), false);
  b.access = accessToken;
  clock.now += 15 * MINUTE;
  assert.equal(await b.signedIn(), false);
  assert.equal((await b.post('auth/refresh')).status, 200);
  assert.ok(await b.signedIn());
});

test('a session ends after 30 days without use', async (t) => {
  const { browser, clock } = setUp(t);
  const b = browser();
  await b.signUp();
  clock.now += 29 * DAY;
  assert.equal((await b.post('auth/refresh')).status, 200);
  clock.now += 30 * DAY;
  assert.equal((await b.post('auth/refresh')).status, 401);
});

test('a refresh whose answer was lost works again, once', async (t) => {
  const { browser } = setUp(t);
  const b = browser();
  await b.signUp();
  const before = new Map(b.jar);
  const restore = (jar: Map<string, string>) => {
    for (const [k, v] of jar) b.jar.set(k, v);
  };
  await b.post('auth/refresh');
  const lost = new Map(b.jar);
  restore(before);
  assert.equal((await b.post('auth/refresh')).status, 200);
  assert.ok(await b.signedIn());
  restore(lost);
  assert.equal((await b.post('auth/refresh')).status, 401, 'the lost pair turning up is a copy');
  assert.equal(await b.signedIn(), false);
});

test('an old refresh token coming back ends the session', async (t) => {
  const { browser, lines, clock } = setUp(t);
  const b = browser();
  await b.signUp();
  const stolen = new Map(b.jar);
  await b.post('auth/refresh');
  clock.now += 1000;
  await b.post('auth/refresh');
  const thief = browser('203.0.113.9');
  for (const [k, v] of stolen) thief.jar.set(k, v);
  assert.equal((await thief.post('auth/refresh')).status, 401);
  assert.equal(await b.signedIn(), false);
  assert.match(lines.join(''), /used refresh token came back/);
});

test('a refresh needs the CSRF value, and any change needs our own Origin', async (t) => {
  const { browser, app } = setUp(t);
  const b = browser();
  await b.signUp();
  const jar = new Map(b.jar);
  assert.equal((await b.post('auth/refresh', undefined, { 'x-csrf-token': 'guess' })).status, 401);
  for (const origin of ['https://purifone.cloud', 'null', '']) {
    const res = await b.post('auth/refresh', undefined, { origin });
    assert.equal(res.body.error, 'bad_origin', origin);
  }
  const bare = await app.inject({ method: 'POST', url: '/api/auth/login', payload: ADA });
  assert.equal(bare.json<ApiError>().error, 'bad_origin');
  for (const [k, v] of jar) b.jar.set(k, v);
  assert.equal((await b.post('auth/refresh')).status, 200, 'none of those spent the token');
});

test('after 5 wrong passwords each further try waits longer, from any network; the right one clears it', async (t) => {
  const { browser, clock } = setUp(t);
  await browser().signUp();
  const tryFrom = (i: number, password: string) =>
    browser(`203.0.113.${i}`).post('auth/login', { email: ADA.email, password });
  for (let i = 0; i < 5; i++) assert.equal((await tryFrom(i, 'wrong')).status, 401);
  const waiting = await tryFrom(9, PASSWORD);
  assert.equal(waiting.status, 429);
  assert.equal(waiting.headers['retry-after'], '1');
  clock.now += 1000;
  assert.equal((await tryFrom(10, 'wrong')).status, 401);
  clock.now += 1000;
  assert.equal((await tryFrom(11, PASSWORD)).status, 429, 'the wait doubled');
  clock.now += 1000;
  assert.equal((await tryFrom(12, PASSWORD)).status, 200);
  assert.equal((await tryFrom(13, 'wrong')).status, 401, 'counting starts again');
});

test('wrong passwords sent all at once cannot slip past the count', async (t) => {
  const { browser } = setUp(t);
  await browser().signUp();
  const all = await Promise.all(
    Array.from({ length: 20 }, () => browser().post('auth/login', { email: ADA.email, password: 'wrong' })),
  );
  assert.equal(all.filter((r) => r.status === 401).length, 5);
});

test('one address gets at most 5 mails an hour and one network 60 tries in 15 minutes', async (t) => {
  const { browser, clock, mails } = setUp(t);
  const ask = (i: number, email = 'x@example.org') => browser(`203.0.113.${i}`).post('auth/signup', { ...ADA, email });
  for (let i = 0; i < 5; i++) assert.equal((await ask(i)).status, 202);
  assert.equal((await ask(6)).status, 429);
  assert.equal(mails.length, 5);
  clock.now += HOUR;
  assert.equal((await ask(7)).status, 202);

  const b = browser('2001:db8:1:2:3::4');
  for (let i = 0; i < 60; i++) await b.post('auth/login', { email: `u${i}@example.org`, password: 'wrong' });
  const other = browser('2001:db8:1:2:ffff::1');
  assert.equal((await other.post('auth/login', ADA)).status, 429, 'the same /64 is the same network');
  assert.equal((await browser('2001:db8:1:3::1').post('auth/login', ADA)).status, 401);
});

test('weak passwords and unusable addresses are refused before anything is sent', async (t) => {
  const { browser, mails } = setUp(t);
  const b = browser();
  for (const password of ['short', 'password123456', 'abababababab', 'ada@example.org']) {
    assert.equal((await b.post('auth/signup', { ...ADA, password })).body.error, 'weak_password', password);
  }
  for (const email of ['ada', 'a@b', 'a b@example.org', 'a@b@example.org', '<a>@example.org', 'a,b@example.org']) {
    assert.equal((await b.post('auth/signup', { ...ADA, email })).status, 400, email);
  }
  for (const bad of [
    { ...ADA, password: 'x'.repeat(1025) },
    { ...ADA, name: 'x'.repeat(81) },
    { ...ADA, name: 5 },
    {},
  ]) {
    assert.equal((await b.post('auth/signup', bad)).body.error, 'bad_request');
  }
  assert.equal(mails.length, 0);
});

test('with sign-up closed nobody new gets in, and people with an account still can', async (t) => {
  const { browser, app, db } = setUp(t, { BOARDOM_SIGNUP: 'closed' });
  assert.deepEqual((await app.inject('/api/site')).json(), { signup: false });
  assert.equal((await browser().post('auth/signup', ADA)).body.error, 'signup_closed');
  db.prepare('INSERT INTO users (id, email, name, password_hash, created_at) VALUES (?, ?, ?, ?, 0)').run(
    'u1',
    ADA.email,
    'Ada',
    await hashPassword(PASSWORD, 2 ** 14),
  );
  assert.equal((await browser().post('auth/login', ADA)).status, 200);
});

test('the log and the database hold no password, code or token', async (t) => {
  const { browser, db, lines, lastCode } = setUp(t);
  const b = browser();
  await b.signUp();
  const code = lastCode();
  await b.post('auth/login', { ...ADA, password: 'a wrong password' });
  await b.post('auth/reset/request', { email: ADA.email });
  const secrets = [PASSWORD, 'a wrong password', b.access, b.jar.get('__Host-boardom_session') ?? '', lastCode(), code];
  const tables = ['users', 'sessions', 'refresh_tokens', 'email_codes', 'rate_limits', 'login_failures'];
  const stored = JSON.stringify(tables.map((name) => db.prepare(`SELECT * FROM ${name}`).all()));
  for (const secret of secrets) {
    assert.ok(secret.length >= 6);
    assert.ok(!stored.includes(`"${secret}"`), 'in the database');
    assert.ok(!lines.join('').includes(secret), 'in the log');
  }
  assert.ok(!lines.join('').includes('ada@'), 'an address in the log');
});

test('a mail that fails is logged without the address, and the answer is the same', async (t) => {
  const db = openDb(':memory:');
  const lines: string[] = [];
  const app = buildApp({
    config: readConfig({ BOARDOM_SIGNUP: 'open' }),
    db,
    logStream: { write: (line) => lines.push(line) },
    mailer: () => Promise.reject(new Error('the mail server answered 550, not 250')),
    hash: (password) => hashPassword(password, 2 ** 14),
  });
  t.after(() => {
    db.close();
  });
  const res = await app.inject({ method: 'POST', url: '/api/auth/signup', payload: ADA, headers: { origin: ORIGIN } });
  assert.equal(res.statusCode, 202);
  await app.close();
  assert.match(lines.join(''), /mail was not sent/);
  assert.doesNotMatch(lines.join(''), /ada@/);
});

test('purging removes what has run out and leaves live sessions', async (t) => {
  const { browser, db, clock } = setUp(t);
  const b = browser();
  await b.signUp();
  await browser().post('auth/signup', { ...ADA, email: 'late@example.org' });
  purge(db, clock.now + 2 * DAY);
  const count = (table: string) => db.prepare(`SELECT count(*) AS n FROM ${table}`).get()?.['n'];
  assert.deepEqual(['email_codes', 'rate_limits', 'login_failures', 'sessions'].map(count), [0, 0, 0, 1]);
  purge(db, clock.now + 31 * DAY);
  assert.deepEqual(['refresh_tokens', 'sessions', 'users'].map(count), [0, 0, 1]);
});

test('changing the server secret logs everyone out, refresh cookies included', async (t) => {
  const { browser, db, clock } = setUp(t);
  const b = browser();
  await b.signUp();
  const token = b.jar.get('__Host-boardom_session') ?? '';
  assert.deepEqual(refresh(db, Buffer.alloc(32, 9), token, clock.now), { ok: false, reused: false });
});

test('a cleanup that fails is logged and does not stop the server', (t) => {
  const { db } = setUp(t);
  const closed = openDb(':memory:');
  closed.close();
  const problems: unknown[] = [];
  const log = { error: (what: unknown) => problems.push(what) };
  const stop = keepPurged(closed, log);
  stop();
  assert.equal(problems.length, 1);
  keepPurged(db, log)();
  assert.equal(problems.length, 1);
});

test("a stranger's wrong passwords do not lock out a browser that has logged in before", async (t) => {
  const { browser } = setUp(t);
  const owner = browser();
  await owner.signUp();
  await owner.post('auth/logout');
  const stranger = browser('203.0.113.5');
  for (let i = 0; i < 6; i++) await stranger.post('auth/login', { ...ADA, password: 'wrong' });
  assert.equal((await stranger.post('auth/login', ADA)).status, 429);
  assert.equal((await owner.post('auth/login', ADA)).status, 200);

  await owner.post('auth/logout');
  for (let i = 0; i < 5; i++) assert.equal((await owner.post('auth/login', { ...ADA, password: 'wrong' })).status, 401);
  assert.equal((await owner.post('auth/login', ADA)).status, 429, 'its own tries are still counted');
  const [expiry] = (owner.jar.get('__Host-boardom_known') ?? '').split('.');
  stranger.jar.set('__Host-boardom_known', `${expiry}.${'A'.repeat(43)}`);
  assert.equal((await stranger.post('auth/login', ADA)).status, 429, 'a made-up cookie is no use');
});

test("a stranger's sign-up mails do not use up the owner's reset mails", async (t) => {
  const { browser } = setUp(t);
  await browser().signUp();
  for (let i = 0; i < 6; i++) await browser('203.0.113.5').post('auth/signup', ADA);
  assert.equal((await browser().post('auth/reset/request', { email: ADA.email })).status, 202);
});

test('a reset code is 8 clear letters and digits, and may be typed in small letters with a dash', async (t) => {
  const { browser, lastCode } = setUp(t);
  const b = browser();
  await b.signUp();
  const { body } = await b.post<CodeSent>('auth/reset/request', { email: ADA.email });
  const code = lastCode();
  assert.match(code, /^[A-HJKMNP-TV-Z2-9]{8}$/);
  const typed = `${code.slice(0, 4)}-${code.slice(4)} `.toLowerCase();
  const res = await b.post('auth/reset/confirm', { id: body.id, code: typed, password: 'a brand new password' });
  assert.equal(res.status, 200);
});

test('changing the password makes a mailed reset code useless', async (t) => {
  const { browser, lastCode } = setUp(t);
  const b = browser();
  await b.signUp();
  const { body } = await b.post<CodeSent>('auth/reset/request', { email: ADA.email });
  const code = lastCode();
  assert.equal((await b.post('account/password', { current: PASSWORD, password: 'a brand new password' })).status, 204);
  const res = await b.post('auth/reset/confirm', { id: body.id, code, password: 'the password of a thief' });
  assert.equal(res.body.error, 'bad_code');
});

test('a password can be changed 10 times a day', async (t) => {
  const { browser } = setUp(t);
  const b = browser();
  await b.signUp();
  const change = () => b.post('account/password', { current: PASSWORD, password: PASSWORD });
  for (let i = 0; i < 10; i++) assert.equal((await change()).status, 204);
  assert.equal((await change()).status, 429);
});

test('a session cookie planted by a sibling site is not taken for ours', async (t) => {
  const { browser, app } = setUp(t);
  const [victim, attacker] = [browser(), browser('203.0.113.5')];
  await victim.signUp();
  await attacker.signUp({ ...ADA, email: 'eve@example.org' });
  const planted = attacker.jar.get('__Host-boardom_session') ?? '';
  const ours = [...victim.jar].map(([k, v]) => `${k}=${v}`).join('; ');
  const refreshWith = (cookie: string) =>
    app.inject({
      method: 'POST',
      url: '/api/auth/refresh',
      headers: { origin: ORIGIN, cookie, 'x-csrf-token': victim.jar.get('__Host-boardom_csrf') ?? '' },
    });
  const twice = await refreshWith(`__Host-boardom_session=${planted}; ${ours}`);
  assert.equal(twice.statusCode, 401);
  const odd = await refreshWith(`\u00a0__Host-boardom_session=${planted}; ${ours}`);
  assert.equal(odd.json<Session>().user.email, ADA.email);
});

test('a busy server turns people away without using up their tries or mails', async (t) => {
  const { browser } = setUp(t);
  await browser().signUp();
  const flood = Array.from({ length: 26 }, () => hashPassword('x', 2 ** 14));
  for (let i = 0; i < 6; i++) {
    assert.equal((await browser().post('auth/login', ADA)).body.error, 'busy');
    assert.equal((await browser().post('auth/signup', { ...ADA, email: 'new@example.org' })).body.error, 'busy');
  }
  await Promise.all(flood);
  assert.equal((await browser().post('auth/login', ADA)).status, 200);
  assert.equal((await browser().post('auth/signup', { ...ADA, email: 'new@example.org' })).status, 202);
});

test('what a person got wrong is named', async (t) => {
  const { browser } = setUp(t);
  const refusal = async (who: object) => (await browser().post('auth/signup', { ...ADA, ...who })).body.error;
  assert.equal(await refusal({ email: 'ada@gmail' }), 'bad_email');
  assert.equal(await refusal({ name: '   ' }), 'bad_name');
  assert.equal(await refusal({ password: 'long '.repeat(26) }), 'weak_password');
});

test('a stolen session cannot collect allowances of wrong passwords', async (t) => {
  const { browser } = setUp(t);
  const thief = browser();
  await thief.signUp();
  const cookies = new Set([thief.jar.get('__Host-boardom_known') ?? '']);
  for (let i = 0; i < 5; i++) {
    thief.jar.delete('__Host-boardom_known');
    await thief.post('auth/refresh');
    cookies.add(thief.jar.get('__Host-boardom_known') ?? '');
  }
  let wrongTries = 0;
  for (const cookie of cookies) {
    if (!cookie) continue;
    for (let i = 0; i < 10; i++) {
      const guesser = browser('203.0.113.5');
      guesser.jar.set('__Host-boardom_known', cookie);
      if ((await guesser.post('auth/login', { ...ADA, password: 'wrong' })).status === 401) wrongTries++;
    }
  }
  assert.equal(wrongTries, 5);
});

test('a browser is remembered for a year from its last log in, not longer', async (t) => {
  const { browser, clock } = setUp(t);
  const owner = browser();
  await owner.signUp();
  clock.now += 365 * DAY;
  for (let i = 0; i < 5; i++) await browser('203.0.113.5').post('auth/login', { ...ADA, password: 'wrong' });
  assert.equal((await owner.post('auth/login', ADA)).status, 429);
});

test('a reset also clears the wait of the browser that did it', async (t) => {
  const { browser, lastCode } = setUp(t);
  const b = browser();
  await b.signUp();
  await b.post('auth/logout');
  for (let i = 0; i < 6; i++) await b.post('auth/login', { ...ADA, password: 'wrong' });
  const { body } = await b.post<CodeSent>('auth/reset/request', { email: ADA.email });
  const password = 'a brand new password';
  assert.equal((await b.post('auth/reset/confirm', { id: body.id, code: lastCode(), password })).status, 200);
  await b.post('auth/logout');
  assert.equal((await b.post('auth/login', { ...ADA, password })).status, 200);
});

test('no typed address reaches the count of known browsers', async (t) => {
  const { browser } = setUp(t);
  const owner = browser();
  await owner.signUp();
  await owner.post('auth/logout');
  for (const email of [`known|${ADA.email}`, `known${ADA.email}`]) {
    for (let i = 0; i < 5; i++) await browser('203.0.113.5').post('auth/login', { email, password: 'wrong' });
  }
  assert.equal((await owner.post('auth/login', ADA)).status, 200);
});

test('deleting an account takes its password, its own boards and every trace of the address', async (t) => {
  const { browser, db, mails } = setUp(t);
  const ada = browser();
  await ada.signUp();
  const id = randomUUID();
  await ada.post('boards', { id, title: 'Home' });
  await ada.post(`boards/${id}/invites`, { id: randomUUID(), email: 'bob@example.org', role: 'viewer' });
  db.exec(
    "INSERT INTO users (id, email, name, password_hash, created_at) VALUES ('carl', 'carl@example.org', 'Carl', 'no hash', 0); INSERT INTO boards VALUES ('b', 'Carl’s', 0)",
  );
  db.prepare("INSERT INTO invites VALUES ('i', 'b', ?, 'viewer', 'carl', 0, 9e15, 0)").run(ADA.email.toLowerCase());
  const phone = browser('198.51.100.2');
  await phone.post('auth/login', { email: ADA.email, password: PASSWORD });
  await phone.post('auth/reset/request', { email: ADA.email });
  assert.equal((await browser().post('account/delete', { current: PASSWORD })).status, 401);
  assert.equal((await ada.post('account/delete', { current: 'wrong' })).body.error, 'wrong_password');
  const count = (table: string) => db.prepare(`SELECT count(*) AS n FROM ${table}`).get()?.['n'];
  assert.deepEqual(['users', 'boards', 'email_codes', 'invites'].map(count), [2, 2, 1, 2]);
  assert.equal((await ada.post('account/delete', { current: PASSWORD })).status, 204);
  assert.deepEqual(
    ['users', 'sessions', 'refresh_tokens', 'email_codes', 'boards', 'board_members', 'invites'].map(count),
    [1, 0, 0, 0, 1, 0, 0],
  );
  assert.equal(mails.at(-1)?.mail.subject, 'Your Boardom account was deleted');
  assert.equal(ada.jar.has('__Host-boardom_refresh'), false);
  assert.equal((await phone.post('boards', { id, title: 'x' })).status, 401, 'the other browser is out too');
  assert.equal((await phone.post('auth/refresh')).status, 401);
  await browser().signUp();
  assert.equal(count('users'), 2, 'the address can be used again');
});

test('an account is not deleted while others would be left without an owner; shared boards stay', async (t) => {
  const { browser, db } = setUp(t);
  const ada = browser();
  await ada.signUp();
  const bob = browser('198.51.100.2');
  await bob.signUp({ ...ADA, email: 'bob@example.org', name: 'Bob' });
  const [shared, own] = [randomUUID(), randomUUID()];
  await ada.post('boards', { id: shared, title: 'Shared' });
  await ada.post('boards', { id: own, title: 'Own' });
  const bobId = String(db.prepare("SELECT id FROM users WHERE email = 'bob@example.org'").get()?.['id']);
  db.prepare("INSERT INTO board_members VALUES (?, ?, 'editor')").run(shared, bobId);
  const refused = await ada.post('account/delete', { current: PASSWORD });
  assert.deepEqual([refused.status, refused.body.error], [409, 'sole_owner']);
  assert.match(refused.body.message, /“Shared”/);
  const boards = () =>
    db
      .prepare('SELECT title FROM boards ORDER BY title')
      .all()
      .map((b) => b['title']);
  assert.deepEqual(boards(), ['Own', 'Shared'], 'nothing was deleted');
  db.prepare("UPDATE board_members SET role = 'owner' WHERE user_id = ?").run(bobId);
  assert.equal((await ada.post('account/delete', { current: PASSWORD })).status, 204);
  assert.deepEqual(boards(), ['Shared']);
});

test('a code mailed before sign-up closed makes no account after it', async (t) => {
  const { browser, db, clock } = setUp(t, { BOARDOM_SIGNUP: 'closed' });
  const { secret } = readConfig({});
  const request = { purpose: 'signup', email: ADA.email, name: 'Ada', passwordHash: 'h' } as const;
  const { id, code } = makeCode(db, secret, request, clock.now);
  const { status, body } = await browser().post('auth/confirm', { id, code });
  assert.deepEqual([status, body.error], [403, 'signup_closed']);
  assert.equal(db.prepare('SELECT count(*) AS n FROM users').get()?.['n'], 0);
});
