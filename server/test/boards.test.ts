import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import type { ApiError, Board, BoardList, Card, Moved, Role, Status } from '../../shared/src/api.ts';
import { LIMITS } from '../../shared/src/limits.ts';
import { buildApp } from '../src/app.ts';
import { readConfig } from '../src/config.ts';
import { migrate, MIGRATIONS, openDb, tx } from '../src/db.ts';
import { HOUR } from '../src/limits.ts';
import { startSession } from '../src/sessions.ts';

const ORIGIN = 'http://localhost:5174';
interface Reply<T> {
  status: number;
  body: T;
}

type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE';

/** A server, and people who are already logged in. */
function setUp(t: TestContext) {
  const db = openDb(':memory:');
  const config = readConfig({});
  const clock = { now: Date.UTC(2027, 0, 1) };
  const routes: string[] = [];
  const app = buildApp({
    config,
    db,
    now: () => clock.now,
    logStream: { write: () => undefined },
    onRoute: (method, url) => routes.push(`${method} ${url}`),
  });
  t.after(async () => {
    await app.close();
    db.close();
  });

  function person(name: string) {
    const id = randomUUID();
    db.prepare('INSERT INTO users VALUES (?, ?, ?, ?, 0)').run(id, `${name}@example.org`, name, 'no hash');
    const user = { id, email: `${name}@example.org`, name };
    const token = tx(db, () => startSession(db, config.secret, user, clock.now + 10 * HOUR)).session.accessToken;
    async function send<T = ApiError>(method: Method, url: string, body?: object): Promise<Reply<T>> {
      const res = await app.inject({
        method,
        url: `/api/${url}`,
        ...(body && { payload: body }),
        headers: { origin: ORIGIN, authorization: `Bearer ${token}` },
      });
      return { status: res.statusCode, body: (res.body ? res.json() : undefined) as T };
    }
    const make = async (url: string, title: string, newId: string = randomUUID()) => {
      const { status } = await send('POST', url, { id: newId, title });
      assert.equal(status, 201);
      return newId;
    };
    const board = async (boardId: string) => (await send<Board>('GET', `boards/${boardId}`)).body;
    /** The board as text: "To do: a b | Done: c". */
    const look = async (boardId: string) =>
      (await board(boardId)).lists.map((l) => [`${l.title}:`, ...l.cards.map((c) => c.title)].join(' ')).join(' | ');
    return { id, send, make, board, look };
  }

  const join = (boardId: string, userId: string, role: Role) =>
    db.prepare('INSERT INTO board_members VALUES (?, ?, ?)').run(boardId, userId, role);
  return { app, db, clock, routes, person, join };
}

const NOWHERE = { prev: null, next: null };

/** Two lists, the first with cards a, b and c. */
async function filled(who: ReturnType<ReturnType<typeof setUp>['person']>) {
  const board = await who.make('boards', 'Home');
  const [todo, done] = [
    await who.make(`boards/${board}/lists`, 'Todo'),
    await who.make(`boards/${board}/lists`, 'Done'),
  ];
  const cards = [];
  for (const title of ['a', 'b', 'c']) cards.push(await who.make(`lists/${todo}/cards`, title));
  const [a = '', b = '', c = ''] = cards;
  return { board, todo, done, a, b, c };
}

test('boards, lists and cards are made, renamed and deleted', async (t) => {
  const { person } = setUp(t);
  const ada = person('ada');
  const { board, todo, done, a, b } = await filled(ada);
  assert.equal(await ada.look(board), 'Todo: a b c | Done:');
  assert.equal((await ada.send('PATCH', `boards/${board}`, { title: '  Our \n home ' })).status, 204);
  assert.deepEqual((await ada.send<BoardList>('GET', 'boards')).body.boards, [
    { id: board, title: 'Our home', role: 'owner' },
  ]);
  await ada.send('PATCH', `lists/${todo}`, { title: 'Next' });
  await ada.send('PATCH', `cards/${a}`, { title: 'A' });
  await ada.send('PATCH', `cards/${b}`, { status: 'done' });
  const [next] = (await ada.board(board)).lists;
  assert.deepEqual(
    next?.cards.map((c) => [c.title, c.status]),
    [
      ['A', 'waiting'],
      ['b', 'done'],
      ['c', 'waiting'],
    ],
  );
  await ada.send('DELETE', `cards/${a}`);
  await ada.send('DELETE', `lists/${done}`);
  assert.equal(await ada.look(board), 'Next: b c');
  assert.equal((await ada.send('DELETE', `boards/${board}`)).status, 204);
  assert.equal((await ada.send('GET', `boards/${board}`)).status, 404);
  assert.equal((await ada.send('PATCH', `cards/${b}`, { title: 'x' })).status, 404, 'its cards went with it');
});

test('making the same thing twice makes it once, and gives it back', async (t) => {
  const { person } = setUp(t);
  const ada = person('ada');
  const { board, todo, a } = await filled(ada);
  for (const [url, id] of [
    ['boards', board],
    [`boards/${board}/lists`, todo],
    [`lists/${todo}/cards`, a],
  ] as const) {
    const again = await ada.send<{ id: string; title: string }>('POST', url, { id, title: 'again' });
    assert.equal(again.status, 200, url);
    assert.equal(again.body.id, id);
    assert.notEqual(again.body.title, 'again');
  }
  assert.equal(await ada.look(board), 'Todo: a b c | Done:');
});

test("an id that is someone else's is refused, and nothing of theirs comes back", async (t) => {
  const { person } = setUp(t);
  const [ada, eve] = [person('ada'), person('eve')];
  const { board, todo, a } = await filled(ada);
  const own = await filled(eve);
  for (const [url, id] of [
    ['boards', board],
    [`boards/${own.board}/lists`, todo],
    [`lists/${own.todo}/cards`, a],
  ] as const) {
    const { status, body } = await eve.send('POST', url, { id, title: 'mine' });
    assert.deepEqual([status, body.error], [409, 'id_taken'], url);
  }
  assert.equal((await eve.send('POST', `cards/${own.a}/move`, { listId: todo, ...NOWHERE })).body.error, 'list_gone');
  assert.equal(await ada.look(board), 'Todo: a b c | Done:');
});

test('a card goes where it is dropped, in its list or another, and keeps its status', async (t) => {
  const { person } = setUp(t);
  const ada = person('ada');
  const { board, todo, done, a, b, c } = await filled(ada);
  const move = (card: string, listId: string, prev: string | null, next: string | null) =>
    ada.send<Moved>('POST', `cards/${card}/move`, { listId, prev, next });
  await ada.send('PATCH', `cards/${c}`, { status: 'working' });
  assert.deepEqual((await move(c, todo, null, a)).body, { after: null });
  assert.equal(await ada.look(board), 'Todo: c a b | Done:');
  assert.deepEqual((await move(c, todo, a, b)).body, { after: a });
  assert.equal(await ada.look(board), 'Todo: a c b | Done:');
  assert.deepEqual((await move(c, done, null, null)).body, { after: null });
  assert.deepEqual((await move(a, done, c, null)).body, { after: c });
  assert.equal(await ada.look(board), 'Todo: b | Done: c a');
  assert.equal((await ada.board(board)).lists[1]?.cards[0]?.status, 'working');
});

test('when a neighbour has gone, a card lands beside the other one, or last', async (t) => {
  const { person } = setUp(t);
  const ada = person('ada');
  const { board, todo, done, a, b, c } = await filled(ada);
  const gone = randomUUID();
  const move = (card: string, listId: string, prev: string | null, next: string | null) =>
    ada.send('POST', `cards/${card}/move`, { listId, prev, next });
  await move(c, todo, gone, a);
  assert.equal(await ada.look(board), 'Todo: c a b | Done:');
  await move(c, todo, gone, gone);
  assert.equal(await ada.look(board), 'Todo: a b c | Done:');
  await move(b, done, a, c);
  assert.equal(await ada.look(board), 'Todo: a c | Done: b', 'neighbours in another list do not count');
  await move(a, todo, a, null);
  assert.equal(await ada.look(board), 'Todo: c a | Done: b', 'nor does the card itself');
});

test('lists are put in order the same way', async (t) => {
  const { person } = setUp(t);
  const ada = person('ada');
  const { board, todo, done } = await filled(ada);
  assert.deepEqual((await ada.send('POST', `lists/${done}/move`, { prev: null, next: todo })).body, { after: null });
  assert.equal(await ada.look(board), 'Done: | Todo: a b c');
});

test('hundreds of moves into the same gap keep the order right', async (t) => {
  const { person } = setUp(t);
  const ada = person('ada');
  const { board, todo, a, b, c } = await filled(ada);
  let [last, other] = [b, c];
  for (let i = 0; i < 200; i++) {
    await ada.send('POST', `cards/${other}/move`, { listId: todo, prev: a, next: last });
    [last, other] = [other, last];
    const order = (await ada.board(board)).lists[0]?.cards.map((card) => card.id);
    assert.deepEqual(order, [a, last, other], `after move ${i + 1}`);
  }
});

/** Every route under /api that is about boards, who may use it, and a request that would work. */
const MATRIX: { route: string; least: Role; url: (on: Awaited<ReturnType<typeof filled>>) => string; body?: object }[] =
  [
    { route: 'GET /api/boards/:id', least: 'viewer', url: (on) => `boards/${on.board}` },
    { route: 'PATCH /api/boards/:id', least: 'owner', url: (on) => `boards/${on.board}`, body: { title: 'x' } },
    {
      route: 'POST /api/boards/:id/lists',
      least: 'editor',
      url: (on) => `boards/${on.board}/lists`,
      body: { title: 'x' },
    },
    { route: 'PATCH /api/lists/:id', least: 'editor', url: (on) => `lists/${on.todo}`, body: { title: 'x' } },
    { route: 'POST /api/lists/:id/move', least: 'editor', url: (on) => `lists/${on.todo}/move`, body: NOWHERE },
    {
      route: 'POST /api/lists/:id/cards',
      least: 'editor',
      url: (on) => `lists/${on.todo}/cards`,
      body: { title: 'x' },
    },
    { route: 'PATCH /api/cards/:id', least: 'editor', url: (on) => `cards/${on.a}`, body: { status: 'done' } },
    { route: 'POST /api/cards/:id/move', least: 'editor', url: (on) => `cards/${on.a}/move`, body: NOWHERE },
    { route: 'DELETE /api/cards/:id', least: 'editor', url: (on) => `cards/${on.a}` },
    { route: 'DELETE /api/lists/:id', least: 'editor', url: (on) => `lists/${on.todo}` },
    { route: 'DELETE /api/boards/:id', least: 'owner', url: (on) => `boards/${on.board}` },
  ];

test('every board route lets in only the roles it should; to a stranger the board is not there', async (t) => {
  const { app, db, routes, person, join } = setUp(t);
  await app.ready();
  const people = { stranger: person('eve'), viewer: person('vic'), editor: person('ed'), owner: person('ada') };
  const rank = ['stranger', 'viewer', 'editor', 'owner'] as const;
  for (const { route, least, url, body } of MATRIX) {
    const [method] = route.split(' ') as [Method];
    for (const role of rank) {
      const on = await filled(people.owner);
      join(on.board, people.viewer.id, 'viewer');
      join(on.board, people.editor.id, 'editor');
      const whole = body && { id: randomUUID(), listId: on.done, ...body };
      const nobody = await app.inject({
        method,
        url: `/api/${url(on)}`,
        ...(whole && { payload: whole }),
        headers: { origin: ORIGIN },
      });
      assert.equal(nobody.statusCode, 401, `${route} without logging in`);
      const before = await people.owner.board(on.board);
      const { status, body: answer } = await people[role].send(method, url(on), whole);
      if (role === 'stranger') assert.deepEqual([status, answer.error], [404, 'not_found'], `${route} as ${role}`);
      else if (rank.indexOf(role) < rank.indexOf(least))
        assert.deepEqual([status, answer.error], [403, 'forbidden'], `${route} as ${role}`);
      else assert.ok(status < 300, `${route} as ${role}: ${status}`);
      if (status >= 400)
        assert.deepEqual(await people.owner.board(on.board), before, `${route} as ${role} changed something`);
      db.prepare('DELETE FROM boards').run();
    }
  }
  const open = [
    'GET /api/health',
    'GET /api/site',
    'GET /api/boards',
    'POST /api/boards',
    'POST /api/account/password',
  ];
  const covered = [...MATRIX.map((m) => m.route), ...open];
  const missing = routes.filter((r) => / \/api\//.test(r) && !/^HEAD| \/api\/auth\//.test(r) && !covered.includes(r));
  assert.deepEqual(missing, [], 'routes without a rule in this test');
});

test('the list of boards shows only your own', async (t) => {
  const { person, join } = setUp(t);
  const [ada, eve] = [person('ada'), person('eve')];
  const { board } = await filled(ada);
  assert.deepEqual((await eve.send('GET', 'boards')).body, { boards: [] });
  join(board, eve.id, 'viewer');
  assert.deepEqual((await eve.send('GET', 'boards')).body, { boards: [{ id: board, title: 'Home', role: 'viewer' }] });
});

test('bad input is refused with the reason, and changes nothing', async (t) => {
  const { person } = setUp(t);
  const ada = person('ada');
  const { board, todo, a } = await filled(ada);
  const refused = async (method: Method, url: string, body: object) => (await ada.send(method, url, body)).body.error;
  assert.equal(await refused('POST', 'boards', { id: randomUUID(), title: ' \n ' }), 'bad_title');
  assert.equal(await refused('PATCH', `cards/${a}`, { title: '' }), 'bad_title');
  assert.equal(await refused('PATCH', `cards/${a}`, { status: 'later' }), 'bad_request');
  assert.equal(await refused('PATCH', `cards/${a}`, { status: null }), 'bad_request');
  assert.equal(await refused('POST', 'boards', { id: 'mine', title: 'x' }), 'bad_request');
  assert.equal(await refused('PATCH', `lists/${todo}`, { title: 'x'.repeat(LIMITS.title + 1) }), 'bad_request');
  assert.equal(await refused('POST', `cards/${a}/move`, { listId: todo }), 'bad_request');
  assert.equal(await ada.look(board), 'Todo: a b c | Done:');
});

test('boards, lists and cards stop at their limits, also by moving', async (t) => {
  const { person, db } = setUp(t);
  const ada = person('ada');
  const { board, todo, done, a } = await filled(ada);
  const fill = (table: string, columns: string, n: number, values: (id: string) => string[]) => {
    const insert = db.prepare(`INSERT INTO ${table} VALUES (${columns})`);
    for (let i = 0; i < n; i++) insert.run(...values(randomUUID()));
  };
  fill('cards', "?, ?, 'x', 'waiting', 1, 0", LIMITS.cards, (id) => [id, done]);
  fill('lists', "?, ?, 'x', 1", LIMITS.lists - 2, (id) => [id, board]);
  const more = async (url: string) => (await ada.send('POST', url, { id: randomUUID(), title: 'x' })).body.error;
  assert.equal(await more(`lists/${done}/cards`), 'full');
  assert.equal(await more(`boards/${board}/lists`), 'full');
  assert.equal((await ada.send('POST', `cards/${a}/move`, { listId: done, ...NOWHERE })).body.error, 'full');
  const [first] = (await ada.board(board)).lists.find((l) => l.id === done)?.cards ?? [];
  assert.equal((await ada.send('POST', `cards/${first?.id}/move`, { listId: done, ...NOWHERE })).status, 200);
  assert.equal((await ada.send('POST', `cards/${a}/move`, { listId: todo, ...NOWHERE })).status, 200);
  for (let i = 1; i < LIMITS.boards; i++) await ada.make('boards', 'x');
  assert.equal(await more('boards'), 'full');
});

test('the database itself refuses a card without a real status', (t) => {
  const { db } = setUp(t);
  db.exec("INSERT INTO boards VALUES ('b', 'B', 0); INSERT INTO lists VALUES ('l', 'b', 'L', 0)");
  const add = (status: string | null) =>
    db.prepare("INSERT INTO cards VALUES (?, 'l', 'c', ?, 0, 0)").run(randomUUID(), status);
  for (const status of ['waiting', 'working', 'done'] satisfies Status[]) add(status);
  for (const status of ['', 'later', null]) assert.throws(() => add(status), /constraint/i);
});

test('a card that comes back from a create is a whole card', async (t) => {
  const { person } = setUp(t);
  const ada = person('ada');
  const { todo } = await filled(ada);
  const id = randomUUID();
  const made = await ada.send<Card>('POST', `lists/${todo}/cards`, { id, title: 'milk' });
  assert.deepEqual(made.body, { id, title: 'milk', status: 'waiting' });
  assert.deepEqual((await ada.send<Card>('POST', `lists/${todo}/cards`, { id, title: 'milk' })).body, made.body);
});

test('a database from any earlier version ends up like a new one, with its data', () => {
  const shape = (db: ReturnType<typeof openDb>) =>
    db.prepare("SELECT name, sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY name").all();
  const fresh = openDb(':memory:');
  for (let version = 1; version < MIGRATIONS.length; version++) {
    const db = openDb(':memory:', MIGRATIONS.slice(0, version));
    db.exec("INSERT INTO users VALUES ('u', 'a@example.org', 'A', 'h', 0)");
    migrate(db, MIGRATIONS);
    assert.deepEqual(shape(db), shape(fresh), `from version ${version}`);
    assert.equal(db.prepare('SELECT count(*) AS n FROM users').get()?.['n'], 1);
    db.close();
  }
  fresh.close();
});

test('a title is kept as it is read back, and one that shows nothing is refused', async (t) => {
  const { person } = setUp(t);
  const ada = person('ada');
  const { board, todo } = await filled(ada);
  for (const title of ['\u0000', '\u200b', ' \u0007 ', '\u2066\u2069']) {
    const { body } = await ada.send('POST', `lists/${todo}/cards`, { id: randomUUID(), title });
    assert.equal(body.error, 'bad_title', JSON.stringify(title));
  }
  for (const [title, kept] of [
    ['a\u0000b', 'ab'],
    ['x\ud800', 'x\ufffd'],
    ['👨‍👩‍👧', '👨‍👩‍👧'],
    ['שלום', 'שלום'],
  ] as const) {
    const id = randomUUID();
    const made = await ada.send<Card>('POST', `lists/${todo}/cards`, { id, title });
    const read = (await ada.board(board)).lists[0]?.cards.find((c) => c.id === id);
    assert.deepEqual([made.body.title, read?.title], [kept, kept]);
  }
});

test('an id has one spelling', async (t) => {
  const { person } = setUp(t);
  const ada = person('ada');
  const id = randomUUID();
  for (const other of [id.toUpperCase().replace(/^./, 'A'), `urn:uuid:${id}`]) {
    assert.equal((await ada.send('POST', 'boards', { id: other, title: 'x' })).body.error, 'bad_request');
  }
});

test('one person can make 2000 things an hour; sending a saved one again is never refused', async (t) => {
  const { person, clock, db } = setUp(t);
  const ada = person('ada');
  const { todo, a } = await filled(ada);
  db.prepare('UPDATE rate_limits SET count = 2000').run();
  const add = (id: string) => ada.send('POST', `lists/${todo}/cards`, { id, title: 'x' });
  const refused = await add(randomUUID());
  assert.deepEqual([refused.status, refused.body.error], [429, 'too_many_tries']);
  assert.equal((await add(a)).status, 200);
  clock.now += HOUR;
  assert.equal((await add(randomUUID())).status, 201);
});

test('a whole board stops at its number of cards', async (t) => {
  const { person, db } = setUp(t);
  const ada = person('ada');
  const { board, todo } = await filled(ada);
  const insert = db.prepare("INSERT INTO cards VALUES (?, ?, 'x', 'waiting', 1, 0)");
  for (let made = 3, list = ''; made < LIMITS.boardCards; made++) {
    if (made % 400 === 3) list = await ada.make(`boards/${board}/lists`, 'more');
    insert.run(randomUUID(), list);
  }
  const { body } = await ada.send('POST', `lists/${todo}/cards`, { id: randomUUID(), title: 'x' });
  assert.equal(body.error, 'full');
});
