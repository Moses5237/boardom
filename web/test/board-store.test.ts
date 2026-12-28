import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addCard, removeCard } from '../src/board-changes.ts';
import type { Board } from '../src/board-changes.ts';
import { BoardStore } from '../src/board-store.ts';
import { CallError } from '../src/call-error.ts';
import { aBoard, aCard, look } from './board.ts';

/** A store whose requests are answered by hand: `next('POST new')` is the oldest one like that. */
function setUp() {
  const asked: { what: string; answer: (with_: unknown) => void; refuse: (code: string) => void }[] = [];
  const loaded: (Board | null)[] = [];
  const store = new BoardStore(
    'board',
    'ada',
    (method, path) =>
      new Promise((answer, reject) => {
        asked.push({
          what: `${method} ${path}`,
          answer,
          refuse: (code) => {
            reject(new CallError(code, code));
          },
        });
      }),
    (board) => loaded.push(board),
  );
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  async function next(what: string) {
    await settle();
    const at = asked.findIndex((a) => a.what === what);
    const [found] = asked.splice(at, at < 0 ? 0 : 1);
    if (!found) throw new Error(`no ${what} among: ${asked.map((a) => a.what).join(', ')}`);
    return {
      answer: async (with_?: unknown) => {
        found.answer(with_);
        await settle();
      },
      refuse: async (code: string) => {
        found.refuse(code);
        await settle();
      },
    };
  }
  async function open() {
    void store.load();
    await (await next('GET boards/board')).answer(aBoard());
  }
  const add = (id: string) =>
    store.change({
      label: id,
      apply: (b) => addCard(b, 'todo', aCard(id)),
      send: (request) => request('POST', id),
    });
  const show = () => look(store.state.board);
  return { store, asked, loaded, next, open, add, show, settle };
}

test('changes show at once, and are sent one at a time and in order', async () => {
  const { store, asked, next, open, add, show, settle } = setUp();
  await open();
  const [one, two] = [add('one'), add('two')];
  assert.equal(show(), 'todo: a b c one two | done:');
  assert.equal(store.state.unsaved, 2);
  await settle();
  assert.deepEqual(
    asked.map((a) => a.what),
    ['POST one'],
  );
  await (await next('POST one')).answer();
  await (await next('POST two')).answer();
  assert.deepEqual([await one, await two, store.state.unsaved], [true, true, 0]);
});

for (const code of ['offline', 'busy', 'too_many_tries', 'signed_out', 'unexpected']) {
  test(`after "${code}" nothing is dropped, and a retry sends it all`, async () => {
    const { store, next, open, add, show } = setUp();
    await open();
    void add('one');
    void add('two');
    await (await next('POST one')).refuse(code);
    assert.equal(show(), 'todo: a b c one two | done:');
    assert.deepEqual([store.state.problem, store.state.unsaved], [code, 2]);
    void add('three');
    void store.retry();
    for (const id of ['one', 'two', 'three']) await (await next(`POST ${id}`)).answer();
    assert.deepEqual([store.state.problem, store.state.unsaved], ['', 0]);
  });
}

test('a refused change goes back with its reason; the ones after it are still sent', async () => {
  const { store, next, open, add, show } = setUp();
  await open();
  const [one, two] = [add('one'), add('two')];
  await (await next('POST one')).refuse('full');
  assert.equal(show(), 'todo: a b c two | done:');
  assert.match(store.state.refused.join(), /one.*full/);
  await (await next('POST two')).answer();
  assert.deepEqual([await one, await two], [false, true]);
  // Then the board is read again.
  await (await next('GET boards/board')).answer(aBoard());
  assert.equal(show(), 'todo: a b c | done:');
});

test('an answer from before a saved change does not hide it', async () => {
  const { store, next, open, add, show } = setUp();
  await open();
  void store.load();
  const old = await next('GET boards/board');
  void add('one');
  await (await next('POST one')).answer();
  await old.answer(aBoard());
  assert.equal(show(), 'todo: a b c one | done:', 'the old answer is not shown');
  await (await next('GET boards/board')).answer(addCard(aBoard(), 'todo', aCard('one')));
  assert.equal(show(), 'todo: a b c one | done:');
});

test('a board that is gone ends what was waiting, and says so', async () => {
  const { store, next, open, add } = setUp();
  await open();
  const one = add('one');
  const sending = await next('POST one');
  void store.load();
  await (await next('GET boards/board')).refuse('not_found');
  assert.deepEqual([store.state.gone, store.state.board, await one], [true, null, false]);
  await sending.refuse('offline');
  assert.equal(store.state.problem, '');
  assert.equal(store.state.refused.length, 1, 'what was not saved is named');
  void store.load();
  await (await next('GET boards/board')).answer(aBoard());
  assert.equal(store.state.gone, false, 'back once they are invited again');
});

test('a card deleted somewhere else is missing from what is told; one not saved yet is not', async () => {
  const { store, loaded, next, open, add } = setUp();
  await open();
  void add('one');
  void store.load();
  await (await next('GET boards/board')).answer(removeCard(aBoard(), 'b'));
  assert.equal(look(loaded.at(-1) ?? null), 'todo: a c one | done:');
});

test('a closed store sends nothing more, whatever comes back', async () => {
  const { store, asked, next, open, add, settle } = setUp();
  await open();
  const [one, two] = [add('one'), add('two')];
  const sending = await next('POST one');
  store.close();
  await sending.answer();
  await settle();
  assert.deepEqual([await one, await two, asked.length], [false, false, 0]);
  assert.equal(await add('three'), false);
});

test('a read that was overtaken is done only when the newer one is', async () => {
  const { store, next, show } = setUp();
  let done = false;
  const first = store.load().then(() => (done = true));
  void store.load();
  await (await next('GET boards/board')).answer({ ...aBoard(), lists: [] });
  assert.equal(done, false);
  await (await next('GET boards/board')).answer(aBoard());
  await first;
  assert.deepEqual(show(), look(aBoard()));
});
