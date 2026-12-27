import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  addCard,
  addItem,
  changeChecklist,
  findCard,
  moveCard,
  moveItem,
  moveList,
  placeAt,
  putLabel,
  removeLabel,
  setLabel,
} from '../src/board-changes.ts';
import { aBoard, aCard, look } from './board.ts';

const NOWHERE = { prev: null, next: null };

test('a card goes after prev, else before next, else last, as on the server', () => {
  const board = aBoard();
  assert.equal(look(moveCard(board, 'c', 'todo', { prev: 'a', next: 'x' })), 'todo: a c b | done:');
  assert.equal(look(moveCard(board, 'c', 'todo', { prev: 'gone', next: 'a' })), 'todo: c a b | done:');
  assert.equal(look(moveCard(board, 'a', 'todo', NOWHERE)), 'todo: b c a | done:');
  assert.equal(look(moveCard(board, 'a', 'done', { prev: 'b', next: 'c' })), 'todo: b c | done: a');
});

test('a move about something that is gone changes nothing', () => {
  const board = aBoard();
  assert.equal(moveCard(board, 'gone', 'todo', NOWHERE), board);
  assert.equal(moveCard(board, 'a', 'gone', NOWHERE), board);
  assert.equal(moveList(board, 'gone', NOWHERE), board);
});

test('every place there is leads back to itself', () => {
  const items = ['a', 'b', 'c', 'd'].map((id) => ({ id, title: id, done: false }));
  for (const { id } of items) {
    for (let index = 0; index < items.length; index++) {
      const moved = moveItem(items, id, placeAt(items, id, index));
      assert.equal(
        moved.findIndex((item) => item.id === id),
        index,
        `${id} to ${index}`,
      );
      assert.equal(moved.length, items.length);
    }
  }
});

test('doing a change twice is the same as once', () => {
  const board = aBoard();
  const twice = <T>(start: T, change: (from: T) => T) => {
    const once = change(start);
    assert.deepEqual(change(once), once);
  };
  twice(board, (b) => addCard(b, 'done', aCard('new')));
  twice(board, (b) => moveCard(b, 'c', 'todo', { prev: 'a', next: 'b' }));
  twice(board, (b) => moveList(b, 'done', { prev: null, next: 'todo' }));
  twice(board, (b) => setLabel(b, 'a', 'red', true));
  twice(board, (b) => putLabel(b, { id: 'red', name: 'Red', colour: 'red' }));
  twice(board, (b) => changeChecklist(b, 'a', (items) => addItem(items, { id: 'i', title: 'i', done: true })));
});

test('a checklist change keeps the count on the board right', () => {
  const board = changeChecklist(aBoard(), 'a', () => [
    { id: 'i', title: 'i', done: true },
    { id: 'j', title: 'j', done: false },
  ]);
  const card = findCard(board, 'a')?.card;
  assert.deepEqual([card?.itemsDone, card?.items], [1, 2]);
});

test('a deleted label comes off every card', () => {
  const labelled = setLabel(putLabel(aBoard(), { id: 'red', name: 'Red', colour: 'red' }), 'a', 'red', true);
  const board = removeLabel(labelled, 'red');
  assert.deepEqual([board.labels, findCard(board, 'a')?.card.labels], [[], []]);
});
