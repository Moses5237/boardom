import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { ApiError, BoardList, Card, CardDetails, Moved, Role, Status } from '../../shared/src/api.ts';
import { LIMITS } from '../../shared/src/limits.ts';
import { migrate, MIGRATIONS, openDb } from '../src/db.ts';
import { keepPurged } from '../src/purge.ts';
import { HOUR } from '../src/limits.ts';
import { ORIGIN, setUp } from './people.ts';
import type { Method, Person } from './people.ts';

const NOWHERE = { prev: null, next: null };

/** Two lists, the first with cards a, b and c. */
async function filled(who: Person) {
  const board = await who.make('boards', 'Home');
  const [todo, done] = [
    await who.make(`boards/${board}/lists`, 'Todo'),
    await who.make(`boards/${board}/lists`, 'Done'),
  ];
  const cards = [];
  for (const title of ['a', 'b', 'c']) cards.push(await who.make(`lists/${todo}/cards`, title));
  const [a = '', b = '', c = ''] = cards;
  const [label, item] = [randomUUID(), await who.make(`cards/${a}/items`, 'step')];
  assert.equal(
    (await who.send('POST', `boards/${board}/labels`, { id: label, name: 'Urgent', colour: 'red' })).status,
    201,
  );
  return { board, todo, done, a, b, c, label, item };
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

type On = Awaited<ReturnType<typeof filled>> & { guest: string; invite: string };

/** Every route under /api that is about boards, who may use it, and a request that would work. */
const MATRIX: { route: string; least: Role; url: (on: On) => string; body?: object }[] = [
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
  { route: 'GET /api/cards/:id', least: 'viewer', url: (on) => `cards/${on.a}` },
  {
    route: 'PUT /api/cards/:id/description',
    least: 'editor',
    url: (on) => `cards/${on.a}/description`,
    body: { description: 'x', revision: 0 },
  },
  {
    route: 'POST /api/boards/:id/labels',
    least: 'editor',
    url: (on) => `boards/${on.board}/labels`,
    body: { name: 'x', colour: 'blue' },
  },
  {
    route: 'PATCH /api/labels/:id',
    least: 'editor',
    url: (on) => `labels/${on.label}`,
    body: { name: 'x', colour: 'blue' },
  },
  { route: 'PUT /api/cards/:id/labels/:labelId', least: 'editor', url: (on) => `cards/${on.a}/labels/${on.label}` },
  {
    route: 'DELETE /api/cards/:id/labels/:labelId',
    least: 'editor',
    url: (on) => `cards/${on.a}/labels/${on.label}`,
  },
  { route: 'POST /api/cards/:id/items', least: 'editor', url: (on) => `cards/${on.a}/items`, body: { title: 'x' } },
  { route: 'PATCH /api/items/:id', least: 'editor', url: (on) => `items/${on.item}`, body: { done: true } },
  { route: 'POST /api/items/:id/move', least: 'editor', url: (on) => `items/${on.item}/move`, body: NOWHERE },
  { route: 'DELETE /api/items/:id', least: 'editor', url: (on) => `items/${on.item}` },
  { route: 'GET /api/boards/:id/members', least: 'viewer', url: (on) => `boards/${on.board}/members` },
  {
    route: 'PATCH /api/boards/:id/members/:userId',
    least: 'owner',
    url: (on) => `boards/${on.board}/members/${on.guest}`,
    body: { role: 'editor' },
  },
  {
    route: 'DELETE /api/boards/:id/members/:userId',
    least: 'owner',
    url: (on) => `boards/${on.board}/members/${on.guest}`,
  },
  {
    route: 'POST /api/boards/:id/invites',
    least: 'owner',
    url: (on) => `boards/${on.board}/invites`,
    body: { email: 'new@example.org', role: 'viewer' },
  },
  { route: 'DELETE /api/invites/:id', least: 'owner', url: (on) => `invites/${on.invite}` },
  {
    route: 'PUT /api/cards/:id/assignees/:userId',
    least: 'editor',
    url: (on) => `cards/${on.a}/assignees/${on.guest}`,
  },
  {
    route: 'DELETE /api/cards/:id/assignees/:userId',
    least: 'editor',
    url: (on) => `cards/${on.a}/assignees/${on.guest}`,
  },
  { route: 'GET /api/cards/:id/comments', least: 'viewer', url: (on) => `cards/${on.a}/comments` },
  {
    route: 'POST /api/cards/:id/comments',
    least: 'editor',
    url: (on) => `cards/${on.a}/comments`,
    body: { text: 'x' },
  },
  { route: 'DELETE /api/labels/:id', least: 'editor', url: (on) => `labels/${on.label}` },
  { route: 'DELETE /api/cards/:id', least: 'editor', url: (on) => `cards/${on.a}` },
  { route: 'DELETE /api/lists/:id', least: 'editor', url: (on) => `lists/${on.todo}` },
  { route: 'DELETE /api/boards/:id', least: 'owner', url: (on) => `boards/${on.board}` },
];

test('every board route lets in only the roles it should; to a stranger the board is not there', async (t) => {
  const { app, db, routes, person, join } = setUp(t);
  await app.ready();
  const people = { stranger: person('eve'), viewer: person('vic'), editor: person('ed'), owner: person('ada') };
  const guest = person('guest');
  const all = async (board: string) => [
    await people.owner.board(board),
    (await people.owner.send('GET', `boards/${board}/members`)).body,
  ];
  const rank = ['stranger', 'viewer', 'editor', 'owner'] as const;
  for (const { route, least, url, body } of MATRIX) {
    const [method] = route.split(' ') as [Method];
    for (const role of rank) {
      const on = { ...(await filled(people.owner)), guest: guest.id, invite: randomUUID() };
      join(on.board, guest.id, 'viewer');
      const waiting = { id: on.invite, email: 'waiting@example.org', role: 'viewer' };
      await people.owner.send('POST', `boards/${on.board}/invites`, waiting);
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
      const before = await all(on.board);
      const { status, body: answer } = await people[role].send(method, url(on), whole);
      if (role === 'stranger') assert.deepEqual([status, answer.error], [404, 'not_found'], `${route} as ${role}`);
      else if (rank.indexOf(role) < rank.indexOf(least))
        assert.deepEqual([status, answer.error], [403, 'forbidden'], `${route} as ${role}`);
      else assert.ok(status < 300, `${route} as ${role}: ${status}`);
      if (status >= 400) assert.deepEqual(await all(on.board), before, `${route} as ${role} changed something`);
      db.exec('DELETE FROM boards; DELETE FROM rate_limits');
    }
  }
  const open = [
    'GET /api/health',
    'GET /api/site',
    // A WebSocket: who hears what is tested in live.test.ts.
    'GET /api/live',
    'GET /api/boards',
    'POST /api/boards',
    'POST /api/account/password',
    'POST /api/account/delete',
    // Their own, and pictures; tested in profile.test.ts.
    'GET /api/account',
    'PUT /api/account/about',
    'PUT /api/account/presence',
    'PUT /api/account/picture',
    'DELETE /api/account/picture',
    'GET /api/pictures/:id',
    // Only what is for the person asking; tested in members.test.ts.
    'GET /api/invites',
    'POST /api/invites/:id/accept',
    'POST /api/invites/:id/decline',
    // The same, and whose comment it is; tested in comments.test.ts.
    'GET /api/notifications',
    'POST /api/notifications/read',
    'PATCH /api/comments/:id',
    'DELETE /api/comments/:id',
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
  fill('cards (id, list_id, title, status, position, created_at)', "?, ?, 'x', 'waiting', 1, 0", LIMITS.cards, (id) => [
    id,
    done,
  ]);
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
    db
      .prepare("INSERT INTO cards (id, list_id, title, status, position, created_at) VALUES (?, 'l', 'c', ?, 0, 0)")
      .run(randomUUID(), status);
  for (const status of ['waiting', 'working', 'done'] satisfies Status[]) add(status);
  for (const status of ['', 'later', null]) assert.throws(() => add(status), /constraint/i);
});

test('a card that comes back from a create is a whole card', async (t) => {
  const { person } = setUp(t);
  const ada = person('ada');
  const { todo } = await filled(ada);
  const id = randomUUID();
  const made = await ada.send<Card>('POST', `lists/${todo}/cards`, { id, title: 'milk' });
  assert.deepEqual(made.body, {
    id,
    title: 'milk',
    status: 'waiting',
    due: null,
    labels: [],
    assignees: [],
    comments: 0,
    itemsDone: 0,
    items: 0,
  });
  assert.deepEqual((await ada.send<Card>('POST', `lists/${todo}/cards`, { id, title: 'milk' })).body, made.body);
});

test('a database from any earlier version ends up like a new one, with its data', () => {
  const shape = (db: ReturnType<typeof openDb>) =>
    db.prepare("SELECT name, sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY name").all();
  const fresh = openDb(':memory:');
  for (let version = 1; version < MIGRATIONS.length; version++) {
    const db = openDb(':memory:', MIGRATIONS.slice(0, version));
    db.exec(
      "INSERT INTO users (id, email, name, password_hash, created_at) VALUES ('u', 'a@example.org', 'A', 'h', 0)",
    );
    if (version >= 2) {
      db.exec(`INSERT INTO boards VALUES ('b', 'B', 0); INSERT INTO board_members VALUES ('b', 'u', 'owner');
        INSERT INTO lists VALUES ('l', 'b', 'L', 0);
        INSERT INTO cards (id, list_id, title, status, position, created_at) VALUES ('c', 'l', 'C', 'done', 0, 0)`);
    }
    migrate(db, MIGRATIONS);
    if (version >= 2) {
      const card = db.prepare('SELECT title, status, description, revision, due FROM cards').get();
      assert.deepEqual({ ...card }, { title: 'C', status: 'done', description: '', revision: 0, due: null });
    }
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
  const insert = db.prepare(
    "INSERT INTO cards (id, list_id, title, status, position, created_at) VALUES (?, ?, 'x', 'waiting', 1, 0)",
  );
  for (let made = 3, list = ''; made < LIMITS.boardCards; made++) {
    if (made % 400 === 3) list = await ada.make(`boards/${board}/lists`, 'more');
    insert.run(randomUUID(), list);
  }
  const { body } = await ada.send('POST', `lists/${todo}/cards`, { id: randomUUID(), title: 'x' });
  assert.equal(body.error, 'full');
});

test('a due date is a real day, and can be taken off', async (t) => {
  const { person, db } = setUp(t);
  const ada = person('ada');
  const { board, a } = await filled(ada);
  const due = async () => (await ada.board(board)).lists[0]?.cards[0]?.due;
  assert.equal((await ada.send('PATCH', `cards/${a}`, { due: '2028-02-29' })).status, 204);
  assert.equal(await due(), '2028-02-29');
  for (const wrong of ['2027-02-29', '2027-13-01', '27-01-01', '', 'tomorrow', '2027-01-01T00:00:00Z', 5]) {
    assert.equal((await ada.send('PATCH', `cards/${a}`, { due: wrong })).body.error, 'bad_request', String(wrong));
  }
  await ada.send('PATCH', `cards/${a}`, { title: 'A' });
  assert.equal(await due(), '2028-02-29', 'another change leaves it');
  await ada.send('PATCH', `cards/${a}`, { due: null });
  assert.equal(await due(), null);
  assert.throws(() => db.prepare("UPDATE cards SET due = '2027-02-29'").run(), /constraint/i);
});

test('a description written on an old one is refused, and nothing is lost', async (t) => {
  const { person } = setUp(t);
  const ada = person('ada');
  const { a } = await filled(ada);
  const save = (description: string, revision: number) =>
    ada.send<ApiError & { revision: number }>('PUT', `cards/${a}/description`, { description, revision });
  const read = async () => (await ada.send<CardDetails>('GET', `cards/${a}`)).body;
  assert.deepEqual((await save('one\r\ntwo\u0000 \n\n', 0)).body, { description: 'one\ntwo', revision: 1 });
  assert.equal((await read()).description, 'one\ntwo');
  const late = await save('mine', 0);
  assert.deepEqual([late.status, late.body.error], [409, 'conflict']);
  assert.equal((await read()).description, 'one\ntwo');
  assert.deepEqual(
    (await save('one\ntwo', 0)).body,
    { description: 'one\ntwo', revision: 1 },
    'the same again, after a lost answer',
  );
  assert.deepEqual((await save('', 1)).body, { description: '', revision: 2 });
});

test('descriptions stop at their size: one, a whole board, and how many an hour', async (t) => {
  const { person, db, clock } = setUp(t);
  const ada = person('ada');
  const { a, b } = await filled(ada);
  const save = (card: string, description: string, revision = 0) =>
    ada.send('PUT', `cards/${card}/description`, { description, revision });
  assert.equal((await save(a, 'x'.repeat(LIMITS.description + 1))).body.error, 'bad_request');
  // The largest there is: four bytes each.
  assert.equal((await save(a, '😀'.repeat(LIMITS.description))).status, 200);
  db.prepare('UPDATE cards SET description = ? WHERE id = ?').run('x'.repeat(LIMITS.boardText - 5), a);
  assert.equal((await save(b, 'x'.repeat(6))).body.error, 'full');
  assert.equal((await save(b, 'x'.repeat(5))).status, 200);
  assert.equal((await save(a, 'short', 1)).status, 200);
  // An emoji counts for one, in the new text as in what is there.
  db.prepare('UPDATE cards SET description = ? WHERE id = ?').run('😀'.repeat(LIMITS.boardText - 15), a);
  assert.equal((await save(b, '😀'.repeat(15), 1)).status, 200);
  assert.equal((await save(b, '😀'.repeat(16), 2)).body.error, 'full');
  db.prepare('UPDATE rate_limits SET count = 600').run();
  assert.equal((await save(b, 'more', 2)).status, 429);
  clock.now += HOUR;
  assert.equal((await save(b, 'more', 2)).status, 200);
});

test('labels belong to a board, and go from its cards when deleted', async (t) => {
  const { person } = setUp(t);
  const [ada, eve] = [person('ada'), person('eve')];
  const { board, a, label } = await filled(ada);
  const own = await filled(eve);
  const onCard = async () => (await ada.board(board)).lists[0]?.cards[0]?.labels;
  for (let i = 0; i < 2; i++) assert.equal((await ada.send('PUT', `cards/${a}/labels/${label}`)).status, 204);
  assert.deepEqual(await onCard(), [label]);
  assert.equal((await eve.send('PUT', `cards/${own.a}/labels/${label}`)).body.error, 'label_gone');
  await ada.send('PATCH', `labels/${label}`, { name: ' Soon ', colour: 'teal' });
  assert.deepEqual((await ada.board(board)).labels, [{ id: label, name: 'Soon', colour: 'teal' }]);
  assert.equal((await ada.send('PATCH', `labels/${label}`, { name: ' ', colour: 'teal' })).body.error, 'bad_name');
  assert.equal((await ada.send('PATCH', `labels/${label}`, { name: 'x', colour: 'pink' })).body.error, 'bad_request');
  await ada.send('DELETE', `cards/${a}/labels/${label}`);
  assert.deepEqual(await onCard(), []);
  await ada.send('PUT', `cards/${a}/labels/${label}`);
  await ada.send('DELETE', `labels/${label}`);
  assert.deepEqual(await onCard(), []);
  const add = () => ada.send('POST', `boards/${board}/labels`, { id: randomUUID(), name: 'x', colour: 'blue' });
  for (let i = 0; i < LIMITS.labels; i++) assert.equal((await add()).status, 201);
  assert.equal((await add()).body.error, 'full');
});

test('a checklist is ticked, renamed, ordered and counted on the board', async (t) => {
  const { person, db } = setUp(t);
  const ada = person('ada');
  const { board, a, b, item } = await filled(ada);
  const second = await ada.make(`cards/${a}/items`, 'second');
  const list = async () =>
    (await ada.send<CardDetails>('GET', `cards/${a}`)).body.checklist.map((i) => `${i.done ? 'x' : '-'}${i.title}`);
  await ada.send('PATCH', `items/${item}`, { done: true });
  await ada.send('PATCH', `items/${item}`, { title: 'first' });
  assert.deepEqual(await list(), ['xfirst', '-second']);
  const [card] = (await ada.board(board)).lists[0]?.cards ?? [];
  assert.deepEqual([card?.itemsDone, card?.items], [1, 2]);
  assert.deepEqual((await ada.send<Moved>('POST', `items/${second}/move`, { prev: null, next: item })).body, {
    after: null,
  });
  assert.deepEqual(await list(), ['-second', 'xfirst']);
  assert.equal((await ada.send('POST', `cards/${a}/items`, { id: item, title: 'again' })).status, 200);
  assert.equal((await ada.send('POST', `cards/${b}/items`, { id: item, title: 'again' })).body.error, 'id_taken');
  await ada.send('DELETE', `items/${second}`);
  assert.deepEqual(await list(), ['xfirst']);
  const insert = db.prepare("INSERT INTO checklist_items VALUES (?, ?, 'x', 0, 1)");
  for (let i = 1; i < LIMITS.items; i++) insert.run(randomUUID(), a);
  assert.equal((await ada.send('POST', `cards/${a}/items`, { id: randomUUID(), title: 'x' })).body.error, 'full');
  await ada.send('DELETE', `cards/${a}`);
  assert.equal(db.prepare('SELECT count(*) AS n FROM checklist_items WHERE card_id = ?').get(a)?.['n'], 0);
});

test('what is deleted can no longer be read in the database file', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'boardom-gone-'));
  t.after(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  const file = join(dir, 'boardom.db');
  const db = openDb(file);
  db.exec("INSERT INTO boards VALUES ('b', 'B', 0); INSERT INTO lists VALUES ('l', 'b', 'L', 0)");
  db.prepare(
    "INSERT INTO cards (id, list_id, title, position, created_at, description) VALUES ('c', 'l', ?, 0, 0, ?)",
  ).run('secret title', 'secret text '.repeat(1000));
  const errors: unknown[] = [];
  const hourly = () => {
    keepPurged(db, { error: (what) => errors.push(what) })();
  };
  const found = () => [file, `${file}-wal`].map((path) => readFileSync(path).includes('secret t'));
  hourly();
  assert.deepEqual(found(), [true, false]);
  db.exec('DELETE FROM boards');
  hourly();
  assert.deepEqual([found(), errors], [[false, false], []]);

  // Something else reads it: said, not passed over.
  db.exec('PRAGMA busy_timeout = 0');
  const reader = openDb(file);
  reader.exec('BEGIN; SELECT * FROM boards');
  db.exec("INSERT INTO boards VALUES ('c', 'C', 0)");
  hourly();
  assert.equal(errors.length, 1);
  reader.close();
  db.close();
});
