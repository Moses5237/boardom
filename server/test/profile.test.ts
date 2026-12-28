import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ApiError, Members, PictureSaved, User } from '../../shared/src/api.ts';
import { LIMITS } from '../../shared/src/limits.ts';
import { cleanJpeg } from '../src/jpeg.ts';
import { HOUR } from '../src/limits.ts';
import { ORIGIN, setUp } from './people.ts';
import type { Person } from './people.ts';

const part = (marker: number, ...bytes: number[]) =>
  Buffer.from([0xff, marker, (bytes.length + 2) >> 8, (bytes.length + 2) & 0xff, ...bytes]);
const START = Buffer.from([0xff, 0xd8]);
const TABLES = Buffer.concat([part(0xdb, 1, 2, 3), part(0xc4, 4, 5)]);
const frame = (width: number, height: number) =>
  part(0xc0, 8, height >> 8, height & 0xff, width >> 8, width & 0xff, 1, 1, 0x11, 0);
const SCAN = Buffer.concat([part(0xda, 1, 1, 0, 0, 63, 0), Buffer.from([7, 7, 7, 0xff, 0xd9])]);
const CAMERA = part(0xe1, ...Buffer.from('Exif GPS 51.5N'));
/** Not a picture that shows anything, but built like one. */
const PICTURE = Buffer.concat([START, TABLES, frame(256, 256), SCAN]);

test('a picture is kept without what the camera wrote in it', () => {
  const comment = part(0xfe, ...Buffer.from('by Ada'));
  const raw = Buffer.concat([START, CAMERA, TABLES, comment, frame(256, 256), SCAN]);
  assert.deepEqual(cleanJpeg(raw), PICTURE);
});

test('that holds after the first scan too', () => {
  const more = Buffer.concat([part(0xc4, 6), part(0xda, 1, 1, 0, 0, 63, 1), Buffer.from([8, 0xff, 0, 0xff, 0xd3, 8])]);
  const end = Buffer.from([0xff, 0xd9]);
  const scan = SCAN.subarray(0, -2);
  const raw = Buffer.concat([START, TABLES, frame(256, 256), scan, CAMERA, more, CAMERA, end]);
  assert.deepEqual(cleanJpeg(raw), Buffer.concat([START, TABLES, frame(256, 256), scan, more, end]));
});

test('what is no whole JPEG of a small size is refused', () => {
  const max = LIMITS.pictureSide;
  assert.ok(cleanJpeg(Buffer.concat([START, TABLES, frame(max, max), SCAN])));
  const wrong = {
    empty: Buffer.alloc(0),
    html: Buffer.from('<script>alert(1)</script>'),
    'too wide': Buffer.concat([START, TABLES, frame(max + 1, 1), SCAN]),
    'no height': Buffer.concat([START, TABLES, frame(1, 0), SCAN]),
    'no size': Buffer.concat([START, TABLES, SCAN]),
    'two sizes': Buffer.concat([START, frame(1, 1), frame(1, 1), SCAN]),
    'more after its end': Buffer.concat([PICTURE, Buffer.from('<html>')]),
    'more, with an end of its own': Buffer.concat([PICTURE, Buffer.from('<html>'), Buffer.from([0xff, 0xd9])]),
    'another picture after it': Buffer.concat([PICTURE, START, CAMERA, frame(1, 1), SCAN]),
    'a size after the scan': Buffer.concat([START, SCAN.subarray(0, -2), frame(1, 1), Buffer.from([0xff, 0xd9])]),
  };
  for (const [what, data] of Object.entries(wrong)) assert.equal(cleanJpeg(data), null, what);
  for (let length = 0; length < PICTURE.length; length++) {
    assert.equal(cleanJpeg(PICTURE.subarray(0, length)), null, `cut off at ${length}`);
  }
});

function withPictures(t: Parameters<typeof setUp>[0]) {
  const all = setUp(t);
  const upload = async (who: Person | null, data: Buffer, type = 'image/jpeg') => {
    const res = await all.app.inject({
      method: 'PUT',
      url: '/api/account/picture',
      payload: data,
      headers: { origin: ORIGIN, 'content-type': type, ...(who && { authorization: `Bearer ${who.token}` }) },
    });
    return { status: res.statusCode, body: res.json<PictureSaved & ApiError>() };
  };
  const look = (id: string) => all.app.inject({ method: 'GET', url: `/api/pictures/${id}` });
  return { ...all, upload, look };
}

test('a picture shows for people on the same board, and a new one takes its place', async (t) => {
  const { app, person, join, upload, look, db } = withPictures(t);
  const [ada, bob] = [person('ada'), person('bob')];
  const board = await ada.make('boards', 'Home');
  join(board, bob.id, 'viewer');
  const first = (await upload(ada, PICTURE)).body.picture;
  const seen = async () => (await bob.board(board)).members.find((m) => m.id === ada.id)?.picture;
  assert.equal(await seen(), first);
  const { members } = (await bob.send<Members>('GET', `boards/${board}/members`)).body;
  assert.equal(members.find((m) => m.id === ada.id)?.picture, first);
  const shown = await look(first);
  assert.deepEqual([shown.statusCode, shown.headers['content-type']], [200, 'image/jpeg']);
  assert.equal(shown.headers['x-content-type-options'], 'nosniff');
  assert.deepEqual(shown.rawPayload, PICTURE);

  const again = (etag: string) =>
    app.inject({ method: 'GET', url: `/api/pictures/${first}`, headers: { 'if-none-match': etag } });
  assert.equal(shown.headers['cache-control'], 'private, no-cache');
  assert.equal(shown.headers['cross-origin-resource-policy'], 'same-origin');
  const etag = String(shown.headers.etag);
  assert.deepEqual([(await again(etag)).statusCode, (await again(`W/${etag}`)).statusCode], [304, 304]);
  assert.equal((await again('"other"')).statusCode, 200);

  const second = (await upload(ada, PICTURE)).body.picture;
  assert.equal((await again(etag)).statusCode, 404, 'a browser that still has it is told too');
  assert.notEqual(second, first);
  assert.equal((await look(first)).statusCode, 404);
  assert.equal(await seen(), second);
  assert.equal((await ada.send('DELETE', 'account/picture')).status, 204);
  assert.equal((await ada.send('DELETE', 'account/picture')).status, 204, 'again');
  assert.equal((await look(second)).statusCode, 404);
  assert.equal(await seen(), null);

  await upload(ada, PICTURE);
  db.prepare('DELETE FROM users WHERE id = ?').run(ada.id);
  assert.equal(db.prepare('SELECT count(*) AS n FROM pictures').get()?.['n'], 0, 'goes with the account');
});

test('only a logged-in person sends a picture, as a small JPEG', async (t) => {
  const { app, person, upload } = withPictures(t);
  const ada = person('ada');
  assert.equal((await upload(null, PICTURE)).status, 401);
  assert.deepEqual((await upload(ada, Buffer.from('GIF89a'))).body.error, 'bad_picture');
  assert.equal((await upload(ada, PICTURE, 'image/svg+xml')).status, 415);
  assert.equal((await upload(ada, Buffer.from('{}'), 'application/json')).body.error, 'bad_picture');
  assert.equal((await upload(ada, Buffer.alloc(LIMITS.picture + 1))).status, 413);
  const elsewhere = await app.inject({
    method: 'POST',
    url: '/api/boards',
    payload: PICTURE,
    headers: { origin: ORIGIN, 'content-type': 'image/jpeg', authorization: `Bearer ${ada.token}` },
  });
  assert.equal(elsewhere.statusCode, 415, 'nowhere else');
});

test('a status is one of three, and others see away while Boardom is closed', async (t) => {
  const { person, join } = setUp(t);
  const [ada, bob] = [person('ada'), person('bob')];
  const board = await ada.make('boards', 'Home');
  join(board, bob.id, 'viewer');
  const set = async (presence: unknown) => (await ada.send('PUT', 'account/presence', { presence })).status;
  assert.equal(ada.freshSession().session.user.presence, 'online');
  assert.equal(await set('busy'), 204);
  assert.equal((await ada.send<User>('GET', 'account')).body.presence, 'busy');
  // She has no page open; live.test.ts has the rest.
  assert.equal((await bob.board(board)).members.find((m) => m.id === ada.id)?.presence, 'away');
  for (const wrong of ['', 'gone', null, 1]) assert.equal(await set(wrong), 400);
  // A page from before.
  const old = await ada.send<{ error: string }>('PUT', 'account/about', { about: 'On holiday' });
  assert.deepEqual([old.status, old.body.error], [410, 'status_changed']);
});

test('changes to a profile are limited each hour; the same status again is not one', async (t) => {
  const { person, clock, upload } = withPictures(t);
  const ada = person('ada');
  const set = (presence: string) => ada.send('PUT', 'account/presence', { presence });
  for (let i = 0; i < 30; i++) assert.equal((await set(i % 2 ? 'online' : 'busy')).status, 204);
  assert.equal((await set('away')).status, 429);
  assert.equal((await upload(ada, PICTURE)).status, 429);
  assert.equal((await set('online')).status, 204);
  clock.now += HOUR;
  assert.equal((await set('away')).status, 204);
});
