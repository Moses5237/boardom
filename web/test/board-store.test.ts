import type { Presence } from '../../shared/src/api.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BoardNews } from '../../shared/src/live.ts';
import { addCard, addItem, changeCard, changeChecklist, findCard, removeCard } from '../src/board-changes.ts';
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

const byBob = (id: string, listId = 'todo', after: string | null = null): BoardNews => ({
  kind: 'card',
  card: { ...aCard(id), title: 'by bob' },
  listId,
  after,
});

test('what others change shows at once, under what is still to be saved here', async () => {
  const { store, next, open, add, show } = setUp();
  await open();
  void add('one');
  store.news(byBob('b', 'done'), 2);
  store.news({ kind: 'cardGone', id: 'c' }, 3);
  assert.equal(show(), 'todo: a one | done: b');
  await (await next('POST one')).answer();
  assert.equal(show(), 'todo: a one | done: b');
});

test('a change told before its answer comes is not done again over what came after it', async () => {
  const { store, next, open } = setUp();
  await open();
  const title = () => store.state.board && findCard(store.state.board, 'a')?.card.title;
  void store.change({
    label: 'a',
    apply: (b) => changeCard(b, 'a', { title: 'by ada' }),
    send: (request) => request('PATCH', 'a'),
  });
  const mine = await next('PATCH a');
  store.news({ kind: 'card', card: { ...aCard('a'), title: 'by ada' }, listId: 'todo', after: null }, 2);
  store.news(byBob('a'), 3);
  assert.equal(title(), 'by ada', 'what is not answered yet stays on top');
  store.answeredWith(2);
  await mine.answer();
  assert.equal(title(), 'by bob');
});

test('what is told while the board is being read is not lost, nor done over something newer', async () => {
  const { store, next, open, show } = setUp();
  await open();
  void store.load();
  const reading = await next('GET boards/board');
  store.news({ kind: 'cardGone', id: 'a' }, 2);
  store.news({ kind: 'cardGone', id: 'b' }, 3);
  // Read after the first, before the second; since then `a` was put back in some other way.
  await reading.answer({ ...aBoard(), seq: 2 });
  assert.equal(show(), 'todo: a c | done:');
});

test('once it is live, a board is read again only if it missed something', async () => {
  const { store, asked, next, open, settle } = setUp();
  await open();
  store.ready(1);
  await settle();
  assert.equal(asked.length, 0);
  store.lost();
  store.ready(5);
  await (await next('GET boards/board')).answer({ ...aBoard(), seq: 5 });
  assert.equal(asked.length, 0);
});

test('a status that was told is newer than that of a read, until the connection is lost', async () => {
  const { store, asked, next } = setUp();
  const ada = { id: 'ada', name: 'Ada', picture: null };
  const read = async (presence: Presence) => {
    void store.load();
    await (await next('GET boards/board')).answer({ ...aBoard(), members: [{ ...ada, presence }] });
  };
  const shown = () => store.state.board?.members[0]?.presence;
  await read('away');
  store.ready(1);
  store.presence({ ada: 'online' });
  assert.equal(shown(), 'online');
  const { board } = store.state;
  store.presence({ ada: 'online' });
  assert.equal(store.state.board?.members, board?.members, 'the same again is nothing new');
  await read('away');
  assert.equal(shown(), 'online');
  store.news({ kind: 'head', title: 'Home', role: 'owner', labels: [], members: [{ ...ada, presence: 'busy' }] }, 2);
  assert.equal(shown(), 'busy');
  store.lost();
  assert.equal(shown(), 'busy');
  await read('away');
  assert.equal(shown(), 'away');
  assert.equal(asked.length, 0);
});

test('a board read before it was live is read again if that was too early', async () => {
  const { store, asked, next } = setUp();
  void store.load();
  const early = await next('GET boards/board');
  store.ready(4);
  await early.answer({ ...aBoard(), seq: 3 });
  await (await next('GET boards/board')).answer({ ...aBoard(), seq: 4 });
  assert.deepEqual([asked.length, store.state.board?.seq], [0, 4]);
});

test('being live again sends what was waiting', async () => {
  const { store, next, open, add } = setUp();
  await open();
  const one = add('one');
  await (await next('POST one')).refuse('offline');
  store.ready(1);
  await (await next('POST one')).answer();
  assert.equal(await one, true);
});

test('what is on the open card is read again when someone changes it, and the newest read wins', async () => {
  const { store, asked, next, open, settle } = setUp();
  await open();
  void store.openCard('a');
  const text = (description: string) => ({ description, revision: 1, checklist: [] });
  await (await next('GET boards/board')).answer(aBoard());
  await (await next('GET cards/a')).answer(text('old'));
  const shown = () => store.state.board && findCard(store.state.board, 'a')?.card.details?.description;
  /** As the server tells it. */
  const plain = (id: string) => {
    const card = aCard(id);
    delete card.details;
    return card;
  };
  const changed: BoardNews = { kind: 'card', card: plain('a'), listId: 'todo', after: null, details: true };
  store.news(changed, 2);
  assert.equal(shown(), 'old', 'its fields stay while the new ones are on their way');
  const slow = await next('GET cards/a');
  store.news(changed, 3);
  await (await next('GET cards/a')).answer(text('newest'));
  await slow.answer(text('older'));
  assert.equal(shown(), 'newest');
  assert.equal(asked.length, 0);
  store.news({ ...changed, card: plain('b') }, 4);
  await settle();
  assert.equal(asked.length, 0, 'only of the open card');
  assert.equal(findCard(store.state.board ?? aBoard(), 'b')?.card.details, undefined, 'old ones are not kept');
});

test('what is added to the open card stays on it when the news of it comes before the answer', async () => {
  const { store, next, open } = setUp();
  await open();
  void store.openCard('a');
  const none = { description: '', revision: 0, checklist: [] };
  await (await next('GET boards/board')).answer(aBoard());
  await (await next('GET cards/a')).answer(none);
  const one = { id: 'one', title: 'one', done: false };
  const shown = () =>
    findCard(store.state.board ?? aBoard(), 'a')
      ?.card.details?.checklist.map((i) => i.title)
      .join() ?? 'nothing';
  void store.change({
    label: 'one',
    apply: (b) => changeChecklist(b, 'a', (items) => addItem(items, one)),
    send: (request) => request('POST', 'one'),
  });
  const mine = await next('POST one');
  const card = { ...aCard('a'), items: 1 };
  delete card.details;
  store.news({ kind: 'card', card, listId: 'todo', after: null, details: true }, 2);
  assert.equal(shown(), 'one');
  store.answeredWith(2);
  await mine.answer();
  assert.equal(shown(), 'one');
  // Maybe from before it: not used.
  await (await next('GET cards/a')).answer(none);
  assert.equal(shown(), 'one');
  await (await next('GET cards/a')).answer({ ...none, checklist: [one] });
  assert.equal(shown(), 'one');
});

test('what is on a card shows also when it was read again before the board came', async () => {
  const { store, asked, next } = setUp();
  void store.openCard('a');
  const board = await next('GET boards/board');
  const first = await next('GET cards/a');
  store.ready(1);
  const text = (description: string) => ({ description, revision: 1, checklist: [] });
  await (await next('GET cards/a')).answer(text('newest'));
  await first.answer(text('older'));
  const plain = aBoard();
  for (const card of plain.lists.flatMap((l) => l.cards)) delete card.details;
  await board.answer(plain);
  assert.equal(findCard(store.state.board ?? plain, 'a')?.card.details?.description, 'newest');
  assert.equal(asked.length, 0);
});

test('looking again by itself does not say the same problem again', async () => {
  const { store, next, open, add } = setUp();
  await open();
  void add('one');
  await (await next('POST one')).refuse('offline');
  const said: string[] = [];
  store.watch(() => said.push(store.state.problem));
  store.poll();
  await (await next('POST one')).refuse('offline');
  assert.deepEqual([...new Set(said)], ['offline']);
  store.poll();
  await (await next('POST one')).answer();
  assert.equal(store.state.problem, '');
});

test('news of a kind that is not known yet reads the board again', async () => {
  const { store, next, open } = setUp();
  await open();
  store.news({ kind: 'later' } as unknown as BoardNews, 2);
  await (await next('GET boards/board')).answer({ ...aBoard(), seq: 2 });
  assert.equal(store.state.board?.seq, 2);
});
