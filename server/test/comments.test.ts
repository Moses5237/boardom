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
  for (const empty of ['', ' \n ']) assert.equal((await say(ada, empty)).status, 400);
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
  const page = async (before?: string) =>
    (await ada.send<CommentList>('GET', `cards/${card}/comments${before ? `?before=${before}` : ''}`)).body;
  const seen = [];
  let last = await page();
  for (;;) {
    seen.unshift(last.comments.map((c) => Number(c.text)));
    if (!last.more) break;
    last = await page(last.comments[0]?.id);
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
  await eve.send('POST', `invites/${await invite()}/accept`);
  assert.deepEqual(await news(ada), ['eve joined Home', 'eve declined Home']);
  await ada.send('PATCH', `boards/${board}/members/${vic.id}`, { role: 'editor' });
  await ada.send('PATCH', `boards/${board}/members/${vic.id}`, { role: 'editor' });
  assert.deepEqual(await news(vic), ['ada role Home']);

  await ada.send('PUT', `cards/${card}/assignees/${bob.id}`);
  const list = async () => (await bob.send<NoticeList>('GET', 'notifications')).body.notices;
  const [seen] = await list();
  await say(ada, 'later');
  assert.equal((await vic.send('POST', 'notifications/read', { upTo: seen?.id })).status, 204);
  assert.deepEqual(
    (await list()).map((n) => n.read),
    [false, false],
    "someone else's changes nothing",
  );
  await bob.send('POST', 'notifications/read', { upTo: seen?.id });
  assert.deepEqual(
    (await list()).map((n) => [n.kind, n.read]),
    [
      ['comment', false],
      ['assigned', true],
    ],
  );
  for (let i = 0; i < LIMITS.notices + 5; i++) await say(ada, String(i));
  assert.equal((await list()).length, LIMITS.notices);
});
