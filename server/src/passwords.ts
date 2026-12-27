import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { LIMITS } from '../../shared/src/limits.ts';

// OWASP's scrypt setting: 128 MiB and about a second a check. The cost is in the stored hash, so it
// can be raised later; weaker hashes are remade at the next log in.
const N = 2 ** 17;
const R = 8;
const P = 1;
const KEY_BYTES = 32;
/** A stored cost outside this is refused, so a tampered row can't hang the server. */
const MIN_N = 2 ** 14;
const MAX_N = 2 ** 20;

/** Each check holds 128 MiB, so a burst has to queue. Past the queue the server says busy at once. */
const SLOTS = 2;
const QUEUE_MAX = 24;

/** Too many passwords are being checked; answered with 503 and Retry-After. */
export class Busy extends Error {
  readonly statusCode = 503;
}

let running = 0;
const queue: (() => void)[] = [];

/** Throws Busy when a check would be turned away. Called just before a try is counted, so that a busy
 *  server doesn't use up anyone's tries. */
export function refuseIfBusy(): void {
  if (running >= SLOTS && queue.length >= QUEUE_MAX) throw new Busy('too many password checks');
}

async function withSlot<T>(work: () => Promise<T>): Promise<T> {
  refuseIfBusy();
  if (running >= SLOTS) {
    // Whoever finishes hands its slot straight over, so `running` stays right.
    await new Promise<void>((resolve) => queue.push(resolve));
  } else {
    running++;
  }
  try {
    return await work();
  } finally {
    const next = queue.shift();
    if (next) next();
    else running--;
  }
}

function derive(password: string, salt: Buffer, cost: number): Promise<Buffer> {
  return withSlot(
    () =>
      new Promise((resolve, reject) => {
        // Node needs a little more than scrypt's own 128·N·r bytes allowed.
        const options = { N: cost, r: R, p: P, maxmem: 256 * cost * R };
        scrypt(password.normalize('NFC'), salt, KEY_BYTES, options, (err, key) => {
          if (err) reject(err);
          else resolve(key);
        });
      }),
  );
}

/** `cost` is for tests, which would take minutes at the real one. */
export async function hashPassword(password: string, cost = N): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(password, salt, cost);
  return ['scrypt', cost, salt.toString('base64url'), key.toString('base64url')].join('$');
}

export async function checkPassword(password: string, stored: string): Promise<boolean> {
  const [kind, n, salt, key] = stored.split('$');
  const cost = Number(n);
  if (kind !== 'scrypt' || !salt || !key || !Number.isInteger(Math.log2(cost)) || cost < MIN_N || cost > MAX_N) {
    throw new Error('a stored password hash is not readable');
  }
  const want = Buffer.from(key, 'base64url');
  const got = await derive(password, Buffer.from(salt, 'base64url'), cost);
  return want.length === got.length && timingSafeEqual(want, got);
}

export function needsRehash(stored: string, cost = N): boolean {
  return Number(stored.split('$')[1]) < cost;
}

const common = new Set(
  readFileSync(new URL('./common-passwords.txt', import.meta.url), 'utf8')
    .split(/\r?\n/)
    .filter(Boolean),
);

const COUNTING = '01234567890123456789';

/** Why a new password is refused, or null. */
export function passwordProblem(password: string, email: string): string | null {
  if (password.length < LIMITS.passwordMin) return `Use at least ${LIMITS.passwordMin} characters.`;
  if (password.length > LIMITS.passwordMax) return `Use at most ${LIMITS.passwordMax} characters.`;
  const plain = password.toLowerCase();
  // The list holds few long ones, so a listed word with digits or repeats added counts as well.
  const stem = plain.replace(/[^\p{L}]+$/u, '');
  const repeated = /^(.{1,6}?)\1+$/u.test(plain);
  const listed = common.has(plain) || common.has(stem) || COUNTING.includes(plain);
  if (listed || repeated || plain === email || plain === email.split('@')[0]) {
    return 'That password is easy to guess. Choose another.';
  }
  return null;
}
