import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { connect as connectTo } from 'node:net';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import type { Board, CommentList } from '../../shared/src/api.ts';
import type { BoardNews, ToBrowser } from '../../shared/src/live.ts';
import { applyNews } from '../../web/src/board-changes.ts';
import { HOUR } from '../src/limits.ts';
import { ORIGIN, setUp } from './people.ts';
import type { Person } from './people.ts';

async function listening(t: TestContext) {
  const all = setUp(t);
  await all.app.listen({ port: 0, host: '127.0.0.1' });
  const { port } = all.app.server.address() as AddressInfo;

  function connect(origin = ORIGIN) {
    // Node's own takes headers, which the browsers' type doesn't know.
    const options = { headers: { origin } } as unknown as string[];
    const socket = new WebSocket(`ws://127.0.0.1:${port}/api/live`, options);
    const heard: ToBrowser[] = [];
    let changed: () => void = () => undefined;
    let code = 0;
    socket.onmessage = ({ data }) => {
      heard.push(JSON.parse(String(data)) as ToBrowser);
      changed();
    };
    socket.onclose = (e) => {
      code = e.code;
      changed();
    };
    const until = async <T>(found: () => T | undefined | false | 0): Promise<T> => {
      const end = AbortSignal.timeout(5000);
      for (;;) {
        const value = found();
        if (value) return value;
        if (end.aborted) throw new Error(`not heard; so far: ${JSON.stringify(heard)}, closed ${code}`);
        await new Promise<void>((resolve) => {
          changed = resolve;
          end.addEventListener('abort', () => {
            resolve();
          });
        });
      }
    };
    return {
      socket,
      heard,
      until,
      open: () => once(socket, 'open'),
      say: (what: object) => {
        socket.send(JSON.stringify(what));
      },
      closed: () => until(() => code),
      isClosed: () => code !== 0,
      news: () => heard.flatMap((m) => (m.kind === 'news' ? [m] : [])),
    };
  }

  /** Someone with a board on screen. */
  async function watch(who: Person, board: string) {
    const page = connect();
    await page.open();
    page.say({ token: who.token });
    page.say({ board });
    await page.until(() => page.heard.some((m) => m.kind === 'ready' || m.kind === 'gone'));
    return page;
  }
  return { ...all, connect, watch, port };
}

/** Same people, labels and so on in the order the ids have: the order in a list of ids says nothing. */
const tidy = (board: Board) => ({
  ...board,
  lists: board.lists.map((l) => ({
    ...l,
    cards: l.cards.map((c) => ({ ...c, labels: c.labels.toSorted(), assignees: c.assignees.toSorted() })),
  })),
});

test('who only hears the news has the same board as who reads it, after any change', async (t) => {
  const { person, watch, join, db } = await listening(t);
  const [ada, bob, cid] = [person('ada'), person('bob'), person('cid')];
  const board = await ada.make('boards', 'Home');
  join(board, bob.id, 'viewer');
  let mirror = await bob.board(board);
  const page = await watch(bob, board);
  let details = 0;

  // Not random from run to run: a failure can be repeated.
  let state = 7;
  const pick = <T>(from: T[]): T | undefined => {
    state = (state * 48_271) % 2_147_483_647;
    return from[state % from.length];
  };
  const place = (ids: string[]) => ({ prev: pick([null, ...ids]) ?? null, next: pick([null, ...ids]) ?? null });
  const { send, make } = ada;
  type Step = () => Promise<unknown>;
  function steps(now: Board): Record<string, Step> {
    const lists = now.lists.map((l) => l.id);
    const [list, card, label] = [pick(now.lists), pick(now.lists.flatMap((l) => l.cards)), pick(now.labels)];
    const items = () =>
      card ? (db.prepare('SELECT id FROM checklist_items WHERE card_id = ?').all(card.id) as { id: string }[]) : [];
    const item = pick(items());
    return {
      addList: () => make(`boards/${board}/lists`, 'list'),
      ...(list && {
        addCard: () => make(`lists/${list.id}/cards`, 'card'),
        addCard2: () => make(`lists/${list.id}/cards`, 'card'),
        renameList: () => send('PATCH', `lists/${list.id}`, { title: randomUUID() }),
        moveList: () => send('POST', `lists/${list.id}/move`, place(lists)),
      }),
      ...(list && lists.length > 3 && { deleteList: () => send('DELETE', `lists/${list.id}`) }),
      ...(list &&
        card && {
          move: () => send('POST', `cards/${card.id}/move`, { listId: list.id, ...place(list.cards.map((c) => c.id)) }),
          status: () => send('PATCH', `cards/${card.id}`, { status: pick(['waiting', 'working', 'done']) }),
          due: () => send('PATCH', `cards/${card.id}`, { due: pick(['2027-01-02', null]), title: 'new' }),
          deleteCard: () => send('DELETE', `cards/${card.id}`),
          assign: () => send('PUT', `cards/${card.id}/assignees/${pick(now.members)?.id}`),
          unassign: () => send('DELETE', `cards/${card.id}/assignees/${pick(now.members)?.id}`),
          comment: () => send('POST', `cards/${card.id}/comments`, { id: randomUUID(), text: 'hello' }),
          addItem: () => make(`cards/${card.id}/items`, 'item'),
          describe: () => send('PUT', `cards/${card.id}/description`, { description: randomUUID(), revision: 0 }),
        }),
      ...(item && {
        tick: () => send('PATCH', `items/${item.id}`, { done: pick([true, false]) }),
        moveItem: () => send('POST', `items/${item.id}/move`, place(items().map((i) => i.id))),
        deleteItem: () => send('DELETE', `items/${item.id}`),
      }),
      addLabel: () => send('POST', `boards/${board}/labels`, { id: randomUUID(), name: 'l', colour: 'blue' }),
      ...(label && {
        putLabel: () => send('PUT', `cards/${card?.id}/labels/${label.id}`),
        takeLabel: () => send('DELETE', `cards/${card?.id}/labels/${label.id}`),
        changeLabel: () => send('PATCH', `labels/${label.id}`, { name: randomUUID(), colour: 'red' }),
        deleteLabel: () => send('DELETE', `labels/${label.id}`),
      }),
      rename: () => send('PATCH', `boards/${board}`, { title: randomUUID() }),
      role: () => send('PATCH', `boards/${board}/members/${bob.id}`, { role: pick(['viewer', 'editor']) }),
      member: () => {
        if (now.members.some((m) => m.id === cid.id)) return send('DELETE', `boards/${board}/members/${cid.id}`);
        join(board, cid.id, 'viewer');
        return send('PATCH', `boards/${board}/members/${cid.id}`, { role: 'editor' });
      },
    };
  }
  const done = new Set<string>();
  for (let i = 0; i < 600; i++) {
    const now = await bob.board(board);
    const [name, step] = pick(Object.entries(steps(now))) ?? [];
    if (!name || !step) continue;
    done.add(name);
    await step();
    const want = await bob.board(board);
    await page.until(() => page.news().at(-1)?.seq === want.seq || want.seq === now.seq);
    for (const { news, seq } of page.news()) {
      mirror = { ...applyNews(mirror, news), seq };
      if (news.kind === 'card' && news.details) details++;
    }
    page.heard.length = 0;
    mirror.seq = want.seq;
    assert.deepEqual(tidy(mirror), tidy(want), `after ${name}, step ${i}`);
    db.exec('DELETE FROM rate_limits');
  }
  assert.equal(done.size, 26, [...done].join(' '));
  assert.ok(details > 20, 'what is on a card was told too');
});

test('a comment is told whole when it is made or changed, and by its id when it is deleted', async (t) => {
  const { person, watch, join } = await listening(t);
  const [ada, bob] = [person('ada'), person('bob')];
  const board = await ada.make('boards', 'Home');
  const card = await ada.make(`lists/${await ada.make(`boards/${board}/lists`, 'l')}/cards`, 'milk');
  join(board, bob.id, 'viewer');
  const page = await watch(bob, board);
  const id = randomUUID();
  const said = async (n: number): Promise<Extract<BoardNews, { kind: 'card' }>> => {
    const found = await page.until(() => page.news()[n]);
    assert.ok(found.news.kind === 'card');
    return found.news;
  };
  const read = async () => (await bob.send<CommentList>('GET', `cards/${card}/comments`)).body.comments[0];
  await ada.send('POST', `cards/${card}/comments`, { id, text: 'two litres' });
  assert.deepEqual((await said(0)).comment, await read());
  await ada.send('POST', `cards/${card}/comments`, { id, text: 'two litres' });
  await ada.send('PATCH', `comments/${id}`, { text: 'three' });
  assert.deepEqual((await said(1)).comment, await read(), 'the same one sent again is no news');
  await ada.send('DELETE', `comments/${id}`);
  const last = await said(2);
  assert.deepEqual([last.commentGone, last.card.comments], [id, 0]);
});

test('only people on the board hear about it, and from the moment they are off it, nothing', async (t) => {
  const { person, watch, join } = await listening(t);
  const [ada, bob, eve] = [person('ada'), person('bob'), person('eve')];
  const board = await ada.make('boards', 'Home');
  join(board, bob.id, 'editor');
  const [bobs, eves] = [await watch(bob, board), await watch(eve, board)];
  assert.deepEqual(eves.heard.at(-1), { kind: 'gone', board });
  await ada.send('PATCH', `boards/${board}/members/${bob.id}`, { role: 'viewer' });
  const { news } = await bobs.until(() => bobs.news()[0]);
  assert.ok(news.kind === 'head' && news.role === 'viewer');
  await ada.send('DELETE', `boards/${board}/members/${bob.id}`);
  await bobs.until(() => bobs.heard.some((m) => m.kind === 'gone'));
  await ada.make(`boards/${board}/lists`, 'secret');
  // Asked and answered after it: had there been news, it would have come first.
  for (const page of [bobs, eves]) {
    const before = page.heard.filter((m) => m.kind === 'gone').length;
    page.say({ board });
    await page.until(() => page.heard.filter((m) => m.kind === 'gone').length > before);
    assert.doesNotMatch(JSON.stringify(page.heard), /secret/);
  }
});

test('deleting a board tells everyone who has it open', async (t) => {
  const { person, watch, join } = await listening(t);
  const [ada, bob] = [person('ada'), person('bob')];
  const board = await ada.make('boards', 'Home');
  join(board, bob.id, 'viewer');
  const page = await watch(bob, board);
  await ada.send('DELETE', `boards/${board}`);
  await page.until(() => page.heard.some((m) => m.kind === 'gone'));
});

test('an ended session, or a token that ran out, hears nothing more and is closed', async (t) => {
  const { person, watch, join, clock, app } = await listening(t);
  const [ada, bob, cid] = [person('ada'), person('bob'), person('cid')];
  const board = await ada.make('boards', 'Home');
  join(board, bob.id, 'viewer');
  join(board, cid.id, 'viewer');
  const [bobs, cids] = [await watch(bob, board), await watch(cid, board)];
  assert.equal((await bob.send('POST', 'auth/logout-all')).status, 204);
  assert.equal(await bobs.closed(), 4401, 'at once, not when something changes');
  assert.equal(cids.isClosed(), false);
  clock.now += 11 * HOUR;
  const { accessToken } = ada.freshToken(clock.now);
  await app.inject({
    method: 'POST',
    url: `/api/boards/${board}/lists`,
    payload: { id: randomUUID(), title: 'late' },
    headers: { origin: ORIGIN, authorization: `Bearer ${accessToken}` },
  });
  assert.equal(await cids.closed(), 4401);
  assert.deepEqual(cids.news(), []);
});

test('a new token keeps the connection; that of someone else ends it', async (t) => {
  const { person, watch, join, clock } = await listening(t);
  const [ada, bob] = [person('ada'), person('bob')];
  const board = await ada.make('boards', 'Home');
  join(board, bob.id, 'viewer');
  const page = await watch(bob, board);
  clock.now += 11 * HOUR;
  page.say({ token: bob.freshToken(clock.now).accessToken });
  page.say({ board });
  await page.until(() => page.heard.filter((m) => m.kind === 'ready').length === 2);
  page.say({ token: ada.freshToken(clock.now).accessToken });
  assert.equal(await page.closed(), 4401);
});

test('another site, a browser without a token, and one that sends too much are turned away', async (t) => {
  const { person, connect, watch, app } = await listening(t);
  const ada = person('ada');
  const board = await ada.make('boards', 'Home');
  assert.equal(await connect('https://evil.example').closed(), 1006, 'it is never opened');
  const plain = await app.inject({ url: '/api/live', headers: { origin: ORIGIN } });
  assert.deepEqual([plain.statusCode, plain.json<{ error: string }>().error], [404, 'not_found']);
  for (const first of [{ token: 'made.up.token' }, { board }, {}, [], { token: { a: 1 } }]) {
    const page = connect();
    await page.open();
    page.say(first);
    assert.equal(await page.closed(), 4401, JSON.stringify(first));
    assert.deepEqual(page.heard, []);
  }
  const huge = await watch(ada, board);
  huge.socket.send('x'.repeat(5000));
  await huge.closed();
  const busy = await watch(ada, board);
  for (let i = 0; i < 101; i++) busy.say({ board });
  assert.equal(await busy.closed(), 4429);
  const odd = await watch(ada, board);
  odd.socket.send('not json');
  odd.say({ later: true });
  odd.say({ board });
  await odd.until(() => odd.heard.filter((m) => m.kind === 'ready').length === 2);
});

test('a refused connection is closed, whatever it was refused for', async (t) => {
  const { port } = await listening(t);
  const ways = {
    'another site': ['/api/live', 'Host: x', 'Origin: https://evil.example'],
    'no site': ['/api/live', 'Host: x'],
    'no host': ['/api/live', `Origin: ${ORIGIN}`],
    'another route': ['/api/site', 'Host: x', `Origin: ${ORIGIN}`],
    'no such route': ['/nothing.js', 'Host: x', `Origin: ${ORIGIN}`],
  };
  for (const [why, [path, ...headers]] of Object.entries(ways)) {
    const socket = connectTo(port, '127.0.0.1');
    socket.resume();
    socket.write(
      [
        `GET ${path} HTTP/1.1`,
        ...headers,
        'Connection: Upgrade',
        'Upgrade: websocket',
        'Sec-WebSocket-Version: 13',
        'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==',
        '',
        '',
      ].join('\r\n'),
    );
    await once(socket, 'close', { signal: AbortSignal.timeout(2000) }).catch(() => {
      socket.destroy();
      assert.fail(`${why}: left open`);
    });
  }
});

test('one person has at most 20 connections, and one place at most 20 that have not logged in', async (t) => {
  const { person, connect, watch } = await listening(t);
  const [ada, bob] = [person('ada'), person('bob')];
  const board = await ada.make('boards', 'Home');
  for (let i = 0; i < 20; i++) await watch(ada, board);
  const more = connect();
  await more.open();
  more.say({ token: ada.token });
  assert.equal(await more.closed(), 4429);
  const silent = Array.from({ length: 20 }, () => connect());
  await Promise.all(silent.map((s) => s.open()));
  assert.equal(await connect().closed(), 4429);
  silent[0]?.say({ token: bob.token });
  await silent[0]?.until(() => silent[0]?.heard.length);
});

test('people hear of notifications and invites on whatever page they are', async (t) => {
  const { person, connect, join } = await listening(t);
  const [ada, bob] = [person('ada'), person('bob')];
  const board = await ada.make('boards', 'Home');
  const page = connect();
  await page.open();
  page.say({ token: bob.token });
  await page.until(() => page.heard.length);
  let told = 0;
  const hears = async (why: string, act: () => Promise<{ status: number }>) => {
    assert.ok((await act()).status < 300, why);
    told++;
    await page.until(() => page.heard.filter((m) => m.kind === 'you').length === told);
  };
  const id = randomUUID();
  const invite = { id, email: 'bob@example.org', role: 'editor' };
  await hears('invited', () => ada.send('POST', `boards/${board}/invites`, invite));
  await hears('taken back', () => ada.send('DELETE', `invites/${id}`));
  join(board, bob.id, 'editor');
  const card = await ada.make(`lists/${await ada.make(`boards/${board}/lists`, 'l')}/cards`, 'milk');
  await hears('put on a card', () => ada.send('PUT', `cards/${card}/assignees/${bob.id}`));
  await hears('a comment', () => ada.send('POST', `cards/${card}/comments`, { id: randomUUID(), text: 'x' }));
  await hears('read on another tab', () => bob.send('POST', 'notifications/read', { upTo: Number.MAX_SAFE_INTEGER }));
  await hears('removed', () => ada.send('DELETE', `boards/${board}/members/${bob.id}`));
});

test('the answer to a change says which news is about it', async (t) => {
  const { person, app, watch } = await listening(t);
  const ada = person('ada');
  const board = await ada.make('boards', 'Home');
  const page = await watch(ada, board);
  const { headers } = await app.inject({
    method: 'PATCH',
    url: `/api/boards/${board}`,
    payload: { title: 'New' },
    headers: { origin: ORIGIN, authorization: `Bearer ${ada.token}` },
  });
  assert.equal(Number(headers['x-board-seq']), (await page.until(() => page.news()[0])).seq);
});

test('stopping tells the browsers to come back later, and does not wait for one that is silent', async (t) => {
  const { person, watch, app } = await listening(t);
  const ada = person('ada');
  const page = await watch(ada, await ada.make('boards', 'Home'));
  const start = Date.now();
  await Promise.all([app.close(), page.closed()]);
  assert.equal(await page.closed(), 1001);
  assert.ok(Date.now() - start < 3000);
});

test('a change that could not be kept is not answered as saved, nor told', async (t) => {
  const { person, watch, join, db } = await listening(t);
  const [ada, bob] = [person('ada'), person('bob')];
  const board = await ada.make('boards', 'Home');
  const card = await ada.make(`lists/${await ada.make(`boards/${board}/lists`, 'l')}/cards`, 'milk');
  join(board, bob.id, 'editor');
  const page = await watch(ada, board);
  const real = db.exec.bind(db);
  t.mock.method(db, 'exec', (sql: string) => {
    if (sql === 'COMMIT') throw new Error('disk full');
    real(sql);
  });
  for (const [method, path, body] of [
    ['PUT', `cards/${card}/assignees/${bob.id}`, undefined],
    ['PATCH', `boards/${board}/members/${bob.id}`, { role: 'viewer' }],
    ['DELETE', `boards/${board}/members/${bob.id}`, undefined],
    ['POST', `lists/${(await ada.board(board)).lists[0]?.id}/cards`, { id: randomUUID(), title: 'x' }],
  ] as const) {
    assert.equal((await ada.send(method, path, body)).status, 500, `${method} ${path}`);
  }
  page.say({ board });
  await page.until(() => page.heard.filter((m) => m.kind === 'ready').length === 2);
  assert.deepEqual(page.news(), []);
});
