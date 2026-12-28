import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';

const WATCH = fileURLToPath(new URL('../../deploy/watch.sh', import.meta.url));
const HOUR = 3_600_000;

/** The real script on a pretend server: `curl` answers as told, and `docker` writes down the mail. */
function setUp(t: TestContext) {
  const home = mkdtempSync(join(tmpdir(), 'boardom-watch-'));
  t.after(() => {
    rmSync(home, { recursive: true, force: true });
  });
  const at = (...parts: string[]) => join(home, ...parts);
  for (const dir of ['bin', 'boardom-backups', 'boardom/deploy']) mkdirSync(at(dir), { recursive: true });
  cpSync(WATCH, at('boardom/deploy/watch.sh'));
  writeFileSync(at('boardom/.env'), 'BOARDOM_ORIGIN=https://b.example\nBOARDOM_ALERT_TO=ada@example.org\n');
  const command = (name: string, script: string) => {
    writeFileSync(at('bin', name), `#!/bin/sh\n${script}\n`);
    chmodSync(at('bin', name), 0o755);
  };
  command('curl', '[ ! -f "$HOME/down" ]');
  command(
    'docker',
    '[ ! -f "$HOME/no-mail" ] || exit 1\nwhile [ $# -gt 3 ]; do shift; done\nprintf "%s|%s|%s" "$1" "$2" "$3" >"$HOME/mail"',
  );
  const age = (path: string, hours: number) => {
    const then = new Date(Date.now() - hours * HOUR);
    writeFileSync(at(path), existsSync(at(path)) ? readFileSync(at(path)) : '');
    utimesSync(at(path), then, then);
  };
  age('boardom-backups/boardom-1.db', 1);
  const run = () => {
    rmSync(at('mail'), { force: true });
    const env = { HOME: home, PATH: `${at('bin')}:/usr/bin:/bin`, WATCH_PAUSE: '0' };
    const { status } = spawnSync('sh', [at('boardom/deploy/watch.sh')], { env });
    return { status, mail: existsSync(at('mail')) ? readFileSync(at('mail'), 'utf8') : null };
  };
  return { at, age, run };
}

const options = { skip: process.platform === 'win32' };

test('no mail while all is well, one when the site goes down, one when it is back', options, (t) => {
  const { at, age, run } = setUp(t);
  assert.deepEqual(run(), { status: 0, mail: null });
  writeFileSync(at('down'), '');
  assert.match(run().mail ?? '', /^ada@example\.org\|Boardom needs a look\|- https:\/\/b\.example does not answer/);
  assert.equal(run().mail, null, 'said once');
  age('boardom-backups/watch-state', 25);
  assert.match(run().mail ?? '', /does not answer/, 'and again after a day');
  rmSync(at('down'));
  assert.equal(run().mail, null, 'not at the first good look');
  writeFileSync(at('down'), '');
  assert.equal(run().mail, null, 'down again: said already');
  rmSync(at('down'));
  assert.equal(run().mail, null);
  assert.match(run().mail ?? '', /\|Boardom works again\|Everything works again/);
  assert.equal(run().mail, null);
});

test('a missing backup and an old second copy are told', options, (t) => {
  const { age, run } = setUp(t);
  age('boardom-backups/boardom-1.db', 27);
  assert.match(run().mail ?? '', /no backup from the last 26 hours/);
  age('boardom-backups/last-pull', 8 * 24);
  assert.match(run().mail ?? '', /no backup[^]*second backup copy/, 'a new problem is told at once');
});

test('a mail that could not be sent is tried again', options, (t) => {
  const { at, run } = setUp(t);
  for (const name of ['down', 'no-mail']) writeFileSync(at(name), '');
  assert.notEqual(run().status, 0);
  rmSync(at('no-mail'));
  assert.match(run().mail ?? '', /does not answer/);
});
