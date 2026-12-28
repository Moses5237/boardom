import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Comment, CommentList } from '../../shared/src/api.ts';
import { putComment, readAgain, removeComment } from '../src/comment-changes.ts';

const said = (at: number, text = ''): Comment => ({ id: `c${at}`, at, text, edited: false, by: null });
const listOf = (more: boolean, ...ats: number[]): CommentList => ({ more, comments: ats.map((at) => said(at)) });
const look = ({ comments, more }: CommentList) =>
  `${more ? '… ' : ''}${comments.map((c) => `${c.at}${c.text}`).join(' ')}`;

test('a comment goes where its time puts it, once', () => {
  assert.equal(look(putComment(listOf(false, 1, 3), said(2))), '1 2 3');
  assert.equal(look(putComment(listOf(false, 1, 3), said(4))), '1 3 4');
  assert.equal(look(putComment(listOf(false, 1, 3), said(3, 'new'))), '1 3new');
  assert.equal(look(putComment(listOf(false, 2), said(1))), '1 2');
  assert.equal(look(putComment(listOf(true), said(1))), '… 1');
  assert.equal(look(putComment(listOf(true, 5, 6), said(1))), '… 5 6', 'further back than is shown');
  assert.equal(look(removeComment(listOf(true, 5, 6), 'c5')), '… 6');
});

test('reading the newest again keeps the older ones that were shown, unless some may be missing between', () => {
  assert.equal(look(readAgain(null, listOf(true, 5, 6))), '… 5 6');
  assert.equal(look(readAgain(listOf(false, 1, 2, 5, 6), listOf(true, 5, 7))), '1 2 5 7');
  assert.equal(look(readAgain(listOf(false, 1, 2), listOf(true, 5, 7))), '… 5 7');
  assert.equal(look(readAgain(listOf(false, 1, 2), listOf(false, 2))), '2');
});
