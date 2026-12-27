import assert from 'node:assert/strict';
import { test } from 'node:test';
import { network } from '../src/limits.ts';
import { Busy, checkPassword, hashPassword, needsRehash, passwordProblem } from '../src/passwords.ts';

const CHEAP = 2 ** 14;

test('a hash checks its own password only, however the accents were typed', async () => {
  const stored = await hashPassword('caf\u00e9 au lait noir', CHEAP);
  assert.ok(await checkPassword('cafe\u0301 au lait noir', stored));
  assert.equal(await checkPassword('cafe au lait noir', stored), false);
  assert.ok(needsRehash(stored));
});

test('the real cost is 2^17, and a stored cost out of bounds is refused', async () => {
  const stored = await hashPassword('x');
  assert.match(stored, /^scrypt\$131072\$/);
  assert.equal(needsRehash(stored), false);
  for (const bad of ['', 'scrypt$1024$aa$aa', 'scrypt$2097152$aa$aa', 'scrypt$20000$aa$aa', 'md5$16384$aa$aa']) {
    await assert.rejects(checkPassword('x', bad), /not readable/, bad);
  }
});

test('past 2 running and 24 waiting the next check is turned away, and later ones work again', async () => {
  const results = await Promise.allSettled(Array.from({ length: 30 }, () => hashPassword('x', CHEAP)));
  const refused = results.filter((r) => r.status === 'rejected');
  assert.equal(refused.length, 4);
  assert.ok(refused.every((r) => r.reason instanceof Busy));
  await hashPassword('x', CHEAP);
});

test('guessable passwords are refused', () => {
  const problem = (p: string) => passwordProblem(p, 'grace.hopper@example.org');
  for (const p of ['elevenchars', 'baseball2024!!', 'aaaaaaaaaaaa', 'Grace.Hopper', 'grace.hopper@example.org']) {
    assert.ok(problem(p), p);
  }
  assert.ok(problem('123456789012'));
  assert.equal(problem('a quiet green teapot'), null);
  assert.equal(problem('80364719250638174925'), null, 'digits only, but not a pattern');
});

test('an IPv6 line counts as one network, and a mapped IPv4 address as itself', () => {
  assert.equal(network('203.0.113.7'), '203.0.113.7');
  assert.equal(network('::ffff:203.0.113.7'), '203.0.113.7');
  assert.equal(network('2001:db8:0:2::1'), network('2001:0db8:0000:0002:ffff:1:2:3'));
  assert.equal(network('2001:db8::1'), '2001:db8:0:0');
  assert.notEqual(network('2001:db8:0:2::1'), network('2001:db8:0:3::1'));
});
