import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import type { BoardList, BoardSummary, InviteList, Members, Role } from '../../shared/src/api.ts';
import { LIMITS } from '../../shared/src/limits.ts';
import { DAY, HOUR } from '../src/limits.ts';
import { purge } from '../src/purge.ts';
import { setUp } from './people.ts';
import type { Person } from './people.ts';

async function invite(who: Person, board: string, name: string, role: Role = 'editor', id: string = randomUUID()) {
  const { status, body } = await who.send('POST', `boards/${board}/invites`, {
    id,
    email: `${name}@Example.org`,
    role,
  });
  return { id, status, error: body.error };
}
const waiting = async (who: Person) => (await who.send<InviteList>('GET', 'invites')).body.invites;
/** "ada:owner bob:editor" */
const members = async (who: Person, board: string) =>
  (await who.send<Members>('GET', `boards/${board}/members`)).body.members.map((m) => `${m.name}:${m.role}`).join(' ');

test('an invited person sees who asks and for what, accepts, and is on the board in that role', async (t) => {
  const { person } = setUp(t);
  const [ada, bob] = [person('ada'), person('bob')];
  const board = await ada.make('boards', 'Home');
  const { id, status } = await invite(ada, board, 'bob');
  assert.equal(status, 201);
  assert.deepEqual(await waiting(bob), [
    { id, board: 'Home', inviter: 'ada', inviterEmail: 'ada@example.org', role: 'editor' },
  ]);
  assert.equal((await bob.send('GET', `boards/${board}`)).status, 404, 'not before accepting');
  const accepted = await bob.send<BoardSummary>('POST', `invites/${id}/accept`);
  assert.deepEqual(accepted, { status: 200, body: { id: board, title: 'Home', role: 'editor' } });
  assert.equal(await members(bob, board), 'ada:owner bob:editor');
  assert.deepEqual(await waiting(bob), []);
  assert.deepEqual(await bob.send('POST', `invites/${id}/accept`), accepted, 'again, after a lost answer');
  assert.equal((await bob.send('POST', `invites/${id}/decline`)).status, 404);
  assert.equal((await ada.send('DELETE', `invites/${id}`)).status, 409, 'too late to take back');
  assert.deepEqual((await ada.send<Members>('GET', `boards/${board}/members`)).body.invites, []);
  await ada.send('DELETE', `boards/${board}/members/${bob.id}`);
  assert.equal((await bob.send('POST', `invites/${id}/accept`)).status, 404, 'it does not let them back in');
  assert.equal((await invite(ada, board, 'bob')).status, 201);
});

test('a declined, cancelled or expired invite lets nobody in, and the address can be invited again', async (t) => {
  const { person, db, clock } = setUp(t);
  const [ada, bob] = [person('ada'), person('bob')];
  const board = await ada.make('boards', 'Home');
  const endings = {
    declined: (id: string) => bob.send('POST', `invites/${id}/decline`),
    cancelled: (id: string) => ada.send('DELETE', `invites/${id}`),
    expired: () => {
      clock.now += 14 * DAY;
      db.exec('UPDATE sessions SET ended_at = NULL');
      return Promise.resolve();
    },
  };
  for (const [how, end] of Object.entries(endings)) {
    const { id, status } = await invite(ada, board, 'bob');
    assert.equal(status, 201, how);
    if (how === 'expired') {
      db.prepare('UPDATE invites SET expires_at = ?').run(clock.now);
    } else await end(id);
    assert.deepEqual(await waiting(bob), [], how);
    assert.equal((await bob.send('POST', `invites/${id}/accept`)).status, 404, how);
  }
  assert.equal((await invite(ada, board, 'bob')).status, 201, 'an expired one is no obstacle');
  purge(db, clock.now + 14 * DAY);
  assert.equal(db.prepare('SELECT count(*) AS n FROM invites').get()?.['n'], 0);
});

test("someone else's invite can't be seen, accepted or declined", async (t) => {
  const { person } = setUp(t);
  const [ada, bob, eve] = [person('ada'), person('bob'), person('eve')];
  const { id } = await invite(ada, await ada.make('boards', 'Home'), 'bob');
  assert.deepEqual(await waiting(eve), []);
  for (const what of ['accept', 'decline']) assert.equal((await eve.send('POST', `invites/${id}/${what}`)).status, 404);
  assert.equal((await waiting(bob)).length, 1);
});

test('the answer to an invite does not tell whether the address has an account', async (t) => {
  const { person } = setUp(t);
  const ada = person('ada');
  person('bob');
  const board = await ada.make('boards', 'Home');
  const answers = [];
  for (const name of ['bob', 'nobody']) {
    const { status, body } = await ada.send<{ email: string }>('POST', `boards/${board}/invites`, {
      id: randomUUID(),
      email: `${name}@example.org`,
      role: 'viewer',
    });
    answers.push([status, Object.keys(body), body.email]);
  }
  assert.deepEqual(answers, [
    [201, ['id', 'email', 'role'], 'bob@example.org'],
    [201, ['id', 'email', 'role'], 'nobody@example.org'],
  ]);
});

test('inviting: sending again makes no second one; members, owners and too many are refused', async (t) => {
  const { person, clock, join } = setUp(t);
  const ada = person('ada');
  const [board, other] = [await ada.make('boards', 'Home'), await ada.make('boards', 'Other')];
  const { id } = await invite(ada, board, 'bob');
  assert.equal((await invite(ada, board, 'bob', 'editor', id)).status, 200);
  assert.equal((await invite(ada, other, 'bob', 'editor', id)).error, 'id_taken');
  assert.equal((await invite(ada, board, 'bob')).error, 'already_invited');
  assert.equal((await invite(ada, board, 'ada')).error, 'already_member');
  assert.equal((await invite(ada, board, 'carl', 'owner')).error, 'bad_request');
  assert.equal((await invite(ada, board, 'not an address')).error, 'bad_email');
  for (let i = 1; i < 20; i++) assert.equal((await invite(ada, board, `p${i}`)).status, 201);
  assert.equal((await invite(ada, board, 'p20')).status, 429);
  clock.now += HOUR;
  for (let i = 21; i < LIMITS.members - 1; i++) join(board, person(`p${i}`).id, 'viewer');
  assert.equal((await invite(ada, board, 'last')).status, 201);
  assert.equal((await invite(ada, board, 'more')).error, 'full');
});

test('a board always keeps an owner; one can hand over and leave', async (t) => {
  const { person, join } = setUp(t);
  const [ada, bob] = [person('ada'), person('bob')];
  const board = await ada.make('boards', 'Home');
  join(board, bob.id, 'viewer');
  const of = (who: Person) => `boards/${board}/members/${who.id}`;
  assert.equal((await ada.send('PATCH', of(ada), { role: 'editor' })).body.error, 'last_owner');
  assert.equal((await ada.send('DELETE', of(ada))).body.error, 'last_owner');
  assert.equal((await ada.send('PATCH', of(bob), { role: 'owner' })).status, 204);
  assert.equal((await ada.send('DELETE', of(ada))).status, 204);
  assert.equal(await members(bob, board), 'bob:owner');
  assert.deepEqual((await ada.send<BoardList>('GET', 'boards')).body.boards, []);
});

test('a new role or a removal counts from the next request', async (t) => {
  const { person, join } = setUp(t);
  const [ada, bob] = [person('ada'), person('bob')];
  const board = await ada.make('boards', 'Home');
  join(board, bob.id, 'editor');
  const add = () => bob.send('POST', `boards/${board}/lists`, { id: randomUUID(), title: 'x' });
  assert.equal((await add()).status, 201);
  await ada.send('PATCH', `boards/${board}/members/${bob.id}`, { role: 'viewer' });
  assert.equal((await add()).status, 403);
  await ada.send('DELETE', `boards/${board}/members/${bob.id}`);
  assert.equal((await add()).status, 404);
  assert.equal((await ada.send('DELETE', `boards/${board}/members/${bob.id}`)).status, 404);
});

test('a viewer can leave, and can remove nobody else', async (t) => {
  const { person, join } = setUp(t);
  const [ada, bob, carl] = [person('ada'), person('bob'), person('carl')];
  const board = await ada.make('boards', 'Home');
  for (const who of [bob, carl]) join(board, who.id, 'viewer');
  assert.equal((await bob.send('DELETE', `boards/${board}/members/${carl.id}`)).status, 403);
  assert.equal((await bob.send('DELETE', `boards/${board}/members/${bob.id}`)).status, 204);
  assert.equal(await members(ada, board), 'ada:owner carl:viewer');
});

test('the invites of an owner who is one no longer stop working', async (t) => {
  for (const change of ['demoted', 'removed'] as const) {
    const { person, join } = setUp(t);
    const [ada, mallory, friend] = [person('ada'), person('mallory'), person('friend')];
    const board = await ada.make('boards', 'Home');
    join(board, mallory.id, 'owner');
    const { id, status } = await invite(mallory, board, 'friend');
    assert.deepEqual([status, (await waiting(friend)).length], [201, 1]);
    const url = `boards/${board}/members/${mallory.id}`;
    await (change === 'demoted' ? ada.send('PATCH', url, { role: 'viewer' }) : ada.send('DELETE', url));
    assert.equal((await friend.send('POST', `invites/${id}/accept`)).status, 404, change);
  }
});

test('only owners see addresses and invites', async (t) => {
  const { person, join } = setUp(t);
  const [ada, bob] = [person('ada'), person('bob')];
  const board = await ada.make('boards', 'Home');
  join(board, bob.id, 'editor');
  await invite(ada, board, 'carl');
  const seen = async (who: Person) => (await who.send<Members>('GET', `boards/${board}/members`)).body;
  assert.deepEqual(await seen(bob), {
    members: [
      { id: ada.id, name: 'ada', presence: 'away', picture: null, role: 'owner' },
      { id: bob.id, name: 'bob', presence: 'away', picture: null, role: 'editor' },
    ],
    invites: [],
  });
  const own = await seen(ada);
  assert.deepEqual([own.members[1]?.email, own.invites[0]?.email], ['bob@example.org', 'carl@example.org']);
});

test('accepting again still answers once the one who invited is no longer an owner', async (t) => {
  const { person } = setUp(t);
  const [ada, bob, carl] = [person('ada'), person('bob'), person('carl')];
  const board = await ada.make('boards', 'Home');
  const { id } = await invite(ada, board, 'bob');
  await bob.send('POST', `invites/${id}/accept`);
  const second = await invite(ada, board, 'carl');
  await carl.send('POST', `invites/${second.id}/accept`);
  await ada.send('PATCH', `boards/${board}/members/${carl.id}`, { role: 'owner' });
  await carl.send('PATCH', `boards/${board}/members/${ada.id}`, { role: 'editor' });
  assert.equal((await bob.send('POST', `invites/${id}/accept`)).status, 200);
});
