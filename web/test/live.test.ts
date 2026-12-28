import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import type { Session } from '../../shared/src/api.ts';
import type { ToBrowser } from '../../shared/src/live.ts';
import { LiveLink } from '../src/live.ts';
import type { Socket } from '../src/live.ts';

const MINUTE = 60_000;

/** A link whose sockets, session and clock are moved by hand. */
function setUp(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
  const sockets: (Socket & { said: string[]; closed: boolean; hear: (message: ToBrowser) => void })[] = [];
  const page = { visible: true, loggedIn: true, reachable: true };
  const refusals: (string | undefined)[] = [];
  let tokens = 0;
  const link = new LiveLink({
    open: () => {
      const said: string[] = [];
      const socket = {
        said,
        closed: false,
        send: (text: string) => said.push(text),
        close: () => (socket.closed = true),
        hear: (message: ToBrowser) => socket.onmessage?.({ data: JSON.stringify(message) }),
        onopen: null,
        onmessage: null,
        onclose: null,
      } as (typeof sockets)[number];
      sockets.push(socket);
      return socket;
    },
    session: (refused) => {
      refusals.push(refused);
      if (!page.reachable) return Promise.reject(new Error('offline'));
      const session = { accessToken: `t${++tokens}`, expiresAt: Date.now() + 15 * MINUTE } as Session;
      return Promise.resolve(page.loggedIn ? session : null);
    },
    visible: () => page.visible,
  });
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  const pass = async (ms: number) => {
    t.mock.timers.tick(ms);
    await settle();
  };
  /** The newest socket, opened and let in. */
  const letIn = async () => {
    await settle();
    const socket = sockets.at(-1);
    assert.ok(socket);
    socket.onopen?.();
    socket.hear({ kind: 'here' });
    return socket;
  };
  const told: string[] = [];
  const listener = {
    ready: (seq: number) => told.push(`ready ${seq}`),
    presence: (people: object) => told.push(`presence ${Object.keys(people).join(' ')}`),
    lost: () => told.push('lost'),
    news: (_: unknown, seq: number) => told.push(`news ${seq}`),
    gone: () => told.push('gone'),
  };
  t.after(() => {
    link.stop();
  });
  return { link, sockets, page, refusals, pass, letIn, told, listener, settle };
}

test('it says who it is first, then which board, and passes on only what is about that one', async (t) => {
  const { link, letIn, told, listener } = setUp(t);
  link.follow('home', listener);
  link.start();
  const socket = await letIn();
  assert.deepEqual(socket.said, ['{"token":"t1"}', '{"board":"home"}']);
  assert.equal(link.live, true);
  socket.hear({ kind: 'ready', board: 'home', seq: 4 });
  socket.hear({ kind: 'news', board: 'other', seq: 5, news: { kind: 'cardGone', id: 'x' } });
  socket.hear({ kind: 'news', board: 'home', seq: 6, news: { kind: 'cardGone', id: 'x' } });
  socket.hear({ kind: 'presence', board: 'other', people: { bob: 'busy' } });
  socket.hear({ kind: 'presence', board: 'home', people: { ada: 'busy' } });
  assert.deepEqual(told, ['ready 4', 'news 6', 'presence ada']);
  const leaveOld = link.follow('work', listener);
  leaveOld();
  assert.deepEqual(socket.said.slice(2), ['{"board":"work"}', '{"board":null}']);
});

test('a broken connection comes back, waiting longer each time, and people look for what they missed', async (t) => {
  const { link, sockets, letIn, pass, told, listener } = setUp(t);
  let looks = 0;
  link.onPerson(() => looks++);
  link.follow('home', listener);
  link.start();
  const first = await letIn();
  assert.equal(looks, 0, 'they have just looked by themselves');
  first.onclose?.({ code: 1006 });
  assert.deepEqual([link.live, told], [false, ['lost']]);
  await pass(1000);
  assert.equal(sockets.length, 2);
  sockets[1]?.onclose?.({ code: 1006 });
  await pass(999);
  assert.equal(sockets.length, 2, 'the second wait is longer');
  await pass(1001);
  assert.equal(sockets.length, 3);
  await letIn();
  assert.deepEqual([link.live, looks], [true, 1]);
});

test('a connection that has gone silent is given up', async (t) => {
  const { link, sockets, letIn, pass } = setUp(t);
  link.start();
  const first = await letIn();
  await pass(50_000);
  first.hear({ kind: 'here' });
  await pass(50_000);
  assert.equal(link.live, true);
  await pass(11_000);
  assert.deepEqual([link.live, first.closed], [false, true]);
  await pass(1000);
  assert.equal(sockets.length, 2);
});

test('before the token runs out a new one goes over the same connection', async (t) => {
  const { link, sockets, letIn, pass } = setUp(t);
  link.start();
  const socket = await letIn();
  for (let at = 0; at < 30; at++) {
    await pass(MINUTE / 2);
    socket.hear({ kind: 'here' });
  }
  assert.deepEqual([socket.said, sockets.length], [['{"token":"t1"}', '{"token":"t2"}'], 1]);
});

test('in the background no log-in is renewed; it comes back with the page', async (t) => {
  const { link, sockets, page, letIn, pass } = setUp(t);
  link.start();
  const socket = await letIn();
  page.visible = false;
  for (let at = 0; at < 30; at++) {
    await pass(MINUTE / 2);
    socket.hear({ kind: 'here' });
  }
  assert.equal(socket.said.length, 1);
  socket.onclose?.({ code: 4401 });
  await pass(5 * MINUTE);
  assert.equal(sockets.length, 1);
  page.visible = true;
  link.wake();
  await letIn();
  assert.deepEqual([sockets.length, link.live], [2, true]);
});

test('a token the server turned down is not used again; when logged out it stops', async (t) => {
  const { link, sockets, page, refusals, letIn, pass } = setUp(t);
  link.start();
  const socket = await letIn();
  socket.onclose?.({ code: 4401 });
  page.loggedIn = false;
  await pass(1000);
  assert.deepEqual(refusals, [undefined, 't1']);
  await pass(5 * MINUTE);
  assert.equal(sockets.length, 1);
});

test('when the server cannot be reached it keeps trying, and stopping ends that', async (t) => {
  const { link, sockets, page, refusals, letIn, pass, settle } = setUp(t);
  page.reachable = false;
  link.start();
  await settle();
  await pass(1000);
  await pass(2000);
  assert.equal(refusals.length, 3);
  page.reachable = true;
  link.wake();
  const socket = await letIn();
  link.stop();
  assert.equal(socket.closed, true);
  await pass(5 * MINUTE);
  assert.equal(sockets.length, 1);
});
