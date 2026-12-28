import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Card } from '../src/board-changes.ts';
import { dropIndex, isOn, matching, NO_FILTER, stillThere } from '../src/filter.ts';
import type { Filter } from '../src/filter.ts';
import { aBoard, aCard } from './board.ts';

const cards: Card[] = [
  { ...aCard('Buy milk'), status: 'done', labels: ['red'], assignees: ['ada'] },
  { ...aCard('Café: buy Bread'), labels: ['red', 'blue'] },
  { ...aCard('שָׁלוֹם'), status: 'done', assignees: ['ada', 'bob'] },
];
const found = (filter: Partial<Filter>) => cards.filter(matching({ ...NO_FILTER, ...filter })).map((c) => c.title);

test('a search finds cards with every word in the title, in any order, whatever the accents and capitals', () => {
  assert.deepEqual(found({ text: 'BUY' }), ['Buy milk', 'Café: buy Bread']);
  assert.deepEqual(found({ text: ' bread  cafe ' }), ['Café: buy Bread']);
  assert.deepEqual(found({ text: 'שלום' }), ['שָׁלוֹם']);
  assert.deepEqual(found({ text: 'buy tea' }), []);
  assert.equal(found({ text: '  ' }).length, 3);
  assert.equal([aCard('أَحمد')].filter(matching({ ...NO_FILTER, text: 'احمد' })).length, 1, 'Arabic');
  assert.equal([aCard('कि')].filter(matching({ ...NO_FILTER, text: 'का' })).length, 0, 'other vowels in Hindi');
});

test('status, label, person and words must all fit', () => {
  assert.equal(found({}).length, 3);
  assert.deepEqual(found({ status: 'done' }), ['Buy milk', 'שָׁלוֹם']);
  assert.deepEqual(found({ label: 'blue' }), ['Café: buy Bread']);
  assert.deepEqual(found({ status: 'done', person: 'ada', label: 'red' }), ['Buy milk']);
  assert.deepEqual(found({ person: 'bob', text: 'milk' }), []);
});

test('a label or person that is gone from the board filters nothing', () => {
  const board = { ...aBoard(), labels: [{ id: 'red', name: 'red', colour: 'red' as const }] };
  assert.equal(stillThere({ ...NO_FILTER, label: 'red' }, board).label, 'red');
  assert.equal(isOn(stillThere({ ...NO_FILTER, label: 'gone', person: 'gone' }, board)), false);
  assert.equal(isOn({ ...NO_FILTER, text: ' ' }), false);
});

test('a dropped card goes next to the shown one, past what is hidden, and stays when dropped where it was', () => {
  const list = { id: 'l', title: 'l', cards: ['a', 'x', 'b', 'y', 'c', 'z'].map(aCard) };
  const isShown = (c: Card) => ['a', 'b', 'c'].includes(c.id);
  assert.equal(dropIndex(list, isShown, 'a', 'b'), null);
  assert.equal(dropIndex(list, isShown, 'c', null), null);
  assert.equal(dropIndex(list, isShown, 'a', 'c'), 3, 'x b y | c z');
  assert.equal(dropIndex(list, isShown, 'c', 'a'), 0);
  assert.equal(dropIndex(list, isShown, 'a', null), 5);
  assert.equal(dropIndex(list, isShown, 'new', 'b'), 2);
  assert.equal(dropIndex(list, isShown, 'new', null), 6);
});
