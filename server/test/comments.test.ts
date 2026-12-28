import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import type { Comment, CommentList, NoticeList } from '../../shared/src/api.ts';
import { LIMITS } from '../../shared/src/limits.ts';
import { setUp } from './people.ts';
import type { Person } from './people.ts';

/** Ada's board with one card; Bob edits, Vic views, Eve is a stranger. */
async function shared(t: TestContext) {
  const { person, join, db, clock } = setUp(t);
  const [ada, bob, vic, eve] = [person('ada'), person('bob'), person('vic'), person('eve')];
  const board = await ada.make('boards', 'Home');
  const list = await ada.make(`boards/${board}/lists`, 'Todo');
  const card = await ada.make(`lists/${list}/cards`, 'milk');
  join(board, bob.id, 'editor');
  join(board, vic.id, 'viewer');
  const say = async (who: Person, text: string, id: string = randomUUID()) => {
    clock.now += 1000;
    return who.send<Comment>('POST', `cards/${card}/comments`, { id, text });
  };
  const news = async (who: Person) =>
    (await who.send<NoticeList>('GET', 'notifications')).body.notices.map((n) => `${n.by} ${n.kind} ${n.about}`);
  const face = async () => (await ada.board(board)).lists[0]?.cards[0];
  return { ada, bob, vic, eve, board, list, card, say, news, face, db };
}

test('people on the board can be put on a card, and hear of it once', async (t) => {
  const { ada, bob, eve, board, card, news, face } = await shared(t);
  const put = (who: Person, whom: Person) => who.send('PUT', `cards/${card}/assignees/${whom.id}`);
  assert.equal((await put(ada, bob)).status, 204);
  assert.equal((await put(ada, bob)).status, 204);
  assert.equal((await put(ada, ada)).status, 204);
  assert.deepEqual((await face())?.assignees.sort(), [ada.id, bob.id].sort());
  assert.deepEqual([await news(bob), await news(ada)], [['ada assigned milk'], []]);
  const refused = await put(ada, eve);
  assert.deepEqual([refused.status, refused.body.error], [404, 'member_gone']);
  assert.deepEqual(await news(eve), []);
  assert.deepEqual(
    (await bob.board(board)).members.map((m) => m.name),
    ['ada', 'bob', 'vic'],
  );
  await bob.send('DELETE', `cards/${card}/assignees/${bob.id}`);
  assert.deepEqual((await face())?.assignees, [ada.id]);
});

test('a comment is kept once, and told to who is on the card but not to its writer', async (t) => {
  const { ada, bob, card, say, news, face } = await shared(t);
  for (const who of [ada, bob]) await ada.send('PUT', `cards/${card}/assignees/${who.id}`);
  const id = randomUUID();
  assert.equal((await say(bob, 'two\r\nbottles ', id)).status, 201);
  const again = await say(bob, 'something else', id);
  assert.deepEqual([again.status, again.body.text], [200, 'two\nbottles']);
  assert.equal((await face())?.comments, 1);
  assert.deepEqual([await news(ada), await news(bob)], [['bob comment milk'], ['ada assigned milk']]);
  const { comments } = (await ada.send<CommentList>('GET', `cards/${card}/comments`)).body;
  assert.deepEqual(
    comments.map((c) => [c.text, c.by?.name, c.edited]),
    [['two\nbottles', 'bob', false]],
  );
  for (const empty of ['', ' \n ', '\u200b']) assert.equal((await say(ada, empty)).status, 400);
  assert.equal((await say(ada, 'x'.repeat(LIMITS.comment + 1))).status, 400);
  assert.equal((await say(ada, 'mine', id)).status, 409, "someone else's id");
});

test('only the writer edits a comment; the writer and the owner delete it', async (t) => {
  const { ada, bob, vic, eve, say, db } = await shared(t);
  const [bobs, adas] = [(await say(bob, 'b')).body.id, (await say(ada, 'a')).body.id];
  const edit = async (who: Person, id: string) => (await who.send('PATCH', `comments/${id}`, { text: 'new' })).status;
  const remove = async (who: Person, id: string) => (await who.send('DELETE', `comments/${id}`)).status;
  assert.deepEqual([await edit(ada, bobs), await edit(vic, bobs), await edit(eve, bobs)], [403, 403, 404]);
  assert.deepEqual([await remove(bob, adas), await remove(vic, adas), await remove(eve, adas)], [403, 403, 404]);
  assert.equal(await edit(bob, bobs), 204);
  assert.deepEqual(
    { ...db.prepare('SELECT text, edited FROM comments WHERE id = ?').get(bobs) },
    { text: 'new', edited: 1 },
  );
  assert.deepEqual([await remove(ada, bobs), await remove(ada, adas), await remove(ada, adas)], [204, 204, 404]);
});

test('comments come 50 at a time, the newest first to be had', async (t) => {
  const { ada, card, say } = await shared(t);
  for (let i = 1; i <= 120; i++) await say(ada, String(i));
  const page = async (first?: Comment) =>
    (await ada.send<CommentList>('GET', `cards/${card}/comments${first ? `?at=${first.at}&before=${first.id}` : ''}`))
      .body;
  const seen = [];
  let last = await page();
  for (;;) {
    seen.unshift(last.comments.map((c) => Number(c.text)));
    if (!last.more) break;
    const [first] = last.comments;
    // Someone may delete the oldest that is shown: the ones before it can still be had.
    if (first) await ada.send('DELETE', `comments/${first.id}`);
    last = await page(first);
  }
  assert.deepEqual(
    seen.map((s) => [s[0], s.at(-1)]),
    [
      [1, 20],
      [21, 70],
      [71, 120],
    ],
  );
});

test('someone who goes leaves their comments, but no place on a card and no news about the board', async (t) => {
  const { ada, bob, board, card, say, news, face, db } = await shared(t);
  await ada.send('PUT', `cards/${card}/assignees/${bob.id}`);
  await say(bob, 'bye');
  await ada.send('DELETE', `boards/${board}/members/${bob.id}`);
  assert.deepEqual(await news(bob), ['ada removed Home']);
  await ada.send('PATCH', `boards/${board}`, { title: 'Secret plans' });
  assert.deepEqual(await news(bob), ['ada removed Home'], 'they do not learn the new title');
  assert.deepEqual([(await face())?.assignees, (await face())?.comments], [[], 1]);
  db.prepare('DELETE FROM users WHERE id = ?').run(bob.id);
  const { comments } = (await ada.send<CommentList>('GET', `cards/${card}/comments`)).body;
  assert.deepEqual(
    comments.map((c) => [c.text, c.by]),
    [['bye', null]],
  );
});

test('joining, declining and a new role are told, and the bell keeps the newest and what is unread', async (t) => {
  const { ada, bob, vic, eve, board, card, say, news } = await shared(t);
  const invite = async () => {
    const id = randomUUID();
    await ada.send('POST', `boards/${board}/invites`, { id, email: 'eve@example.org', role: 'viewer' });
    return id;
  };
  await eve.send('POST', `invites/${await invite()}/decline`);
  await eve.send('POST', `invites/${await invite()}/decline`);
  await eve.send('POST', `invites/${await invite()}/accept`);
  assert.deepEqual(await news(ada), ['eve joined Home', 'null declined Home', 'null declined Home']);
  await ada.send('PATCH', `boards/${board}/members/${vic.id}`, { role: 'editor' });
  await ada.send('PATCH', `boards/${board}/members/${vic.id}`, { role: 'editor' });
  assert.deepEqual(await news(vic), ['ada role Home']);

  await ada.send('PUT', `cards/${card}/assignees/${bob.id}`);
  const list = async () => (await bob.send<NoticeList>('GET', 'notifications')).body.notices;
  const [seen] = await list();
  await say(ada, 'later');
  assert.equal((await vic.send('POST', 'notifications/read', { upTo: seen?.at })).status, 204);
  assert.deepEqual(
    (await list()).map((n) => n.read),
    [false, false],
    "someone else's changes nothing",
  );
  await bob.send('POST', 'notifications/read', { upTo: seen?.at });
  assert.deepEqual(
    (await list()).map((n) => [n.kind, n.read]),
    [
      ['comment', false],
      ['assigned', true],
    ],
  );
});

test('news that was replaced after it was seen leaves the older news read', async (t) => {
  const { ada, bob, card, say } = await shared(t);
  await ada.send('PUT', `cards/${card}/assignees/${bob.id}`);
  await say(ada, 'one');
  const list = async () => (await bob.send<NoticeList>('GET', 'notifications')).body.notices;
  const [seen] = await list();
  await say(ada, 'two');
  await bob.send('POST', 'notifications/read', { upTo: seen?.at });
  assert.deepEqual(
    (await list()).map((n) => [n.kind, n.read]),
    [
      ['comment', false],
      ['assigned', true],
    ],
  );
});

test('one person or a busy card can not fill the bell', async (t) => {
  const { ada, bob, board, card, say, news } = await shared(t);
  await ada.send('PATCH', `boards/${board}/members/${bob.id}`, { role: 'viewer' });
  const put = (id: string) => ada.send('PUT', `cards/${id}/assignees/${bob.id}`);
  for (let i = 0; i < 5; i++) {
    await put(card);
    await say(ada, String(i));
    await ada.send('DELETE', `cards/${card}/assignees/${bob.id}`);
  }
  assert.deepEqual(await news(bob), ['ada comment milk', 'ada assigned milk', 'ada role Home']);
  const list = await ada.make(`boards/${board}/lists`, 'More');
  for (let i = 0; i < LIMITS.cardNotices + 5; i++) await put(await ada.make(`lists/${list}/cards`, `card ${i}`));
  const all = await news(bob);
  assert.equal(all.length, LIMITS.cardNotices + 1);
  assert.equal(all.at(-1), 'ada role Home');
});

test('a card holds so many people, and a board so much text in comments', async (t) => {
  const { ada, bob, vic, card, say, db } = await shared(t);
  const ids = Array.from({ length: LIMITS.assignees - 1 }, () => randomUUID());
  for (const id of ids) {
    db.prepare("INSERT INTO users (id, email, name, password_hash, created_at) VALUES (?, ?, 'x', 'x', 0)").run(id, id);
    db.prepare('INSERT INTO card_assignees (card_id, user_id) VALUES (?, ?)').run(card, id);
  }
  const put = async (who: Person) => (await ada.send('PUT', `cards/${card}/assignees/${who.id}`)).status;
  assert.deepEqual([await put(bob), await put(vic), await put(bob)], [204, 409, 204]);

  const big = (await say(ada, 'big')).body.id;
  db.prepare('UPDATE comments SET text = ? WHERE id = ?').run('x'.repeat(LIMITS.boardComments - 10), big);
  const { id } = (await say(ada, '😀'.repeat(10))).body;
  const change = async (text: string) => (await ada.send('PATCH', `comments/${id}`, { text })).status;
  assert.deepEqual([(await say(ada, 'x')).status, await change('x'.repeat(11))], [409, 409]);
  assert.deepEqual([await change('x'), (await say(ada, 'x'.repeat(9))).status], [204, 201]);
});

test('changing comments counts in the hourly limit; saving the same text again does not', async (t) => {
  const { ada, say, db } = await shared(t);
  const { id } = (await say(ada, 'one')).body;
  db.prepare('UPDATE rate_limits SET count = 2000').run();
  const change = async (text: string) => (await ada.send('PATCH', `comments/${id}`, { text })).status;
  assert.deepEqual([await change('two'), await change('one')], [429, 204]);
  assert.equal(db.prepare('SELECT text FROM comments WHERE id = ?').get(id)?.text, 'one');
});
