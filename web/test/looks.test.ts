import assert from 'node:assert/strict';
import { test } from 'node:test';
import { initials } from '../src/initials.ts';
import { tintOf } from '../src/tint.ts';

test('initials are the first letters of the first and last name', () => {
  assert.equal(initials('ada'), 'A');
  assert.equal(initials('Ada King Lovelace'), 'AL');
  assert.equal(initials('  Ada   Lovelace '), 'AL');
  assert.equal(initials('🦊 Fox'), '🦊F');
  assert.equal(initials(''), '');
});

test('a colour is one of the eight, and always the same for the same id', () => {
  const ids = Array.from({ length: 200 }, (_, i) => `board-${i}`);
  const tints = new Set(ids.map(tintOf));
  assert.deepEqual(
    [...tints].sort(),
    ['0', '1', '2', '3', '4', '5', '6', '7'].map((n) => `tint-${n}`),
  );
  assert.equal(tintOf('board-1'), tintOf('board-1'));
});
