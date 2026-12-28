import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const BACKUP = fileURLToPath(new URL('../../deploy/backup.sh', import.meta.url));
const NAME = 'boardom-2026-12-27T03-17-00-000Z.db';

/** Stands in for docker: the container's volume is the folder `volume`. */
const DOCKER = `#!/bin/sh
case "$*" in
  *" save") echo "/data/${NAME}" ;;
  *" cp "*) cp "$HOME/volume/${NAME}" "$4"; [ ! -f "$HOME/damage" ] || echo x >>"$4"; [ ! -f "$HOME/kill" ] || kill -TERM $PPID ;;
  *" sha256sum "*) sha256sum "$HOME/volume/${NAME}" ;;
  *" rm "*) rm -f "$HOME/volume/${NAME}" ;;
esac
`;

test(
  'a backup is noted with its hash, and one damaged on the way is not kept',
  { skip: process.platform === 'win32' },
  (t) => {
    const home = mkdtempSync(join(tmpdir(), 'boardom-backup-'));
    t.after(() => {
      rmSync(home, { recursive: true, force: true });
    });
    const at = (...parts: string[]) => join(home, ...parts);
    for (const dir of ['bin', 'volume', 'boardom-backups', 'boardom/deploy']) mkdirSync(at(dir), { recursive: true });
    cpSync(BACKUP, at('boardom/deploy/backup.sh'));
    writeFileSync(at('bin/docker'), DOCKER);
    chmodSync(at('bin/docker'), 0o755);
    const run = () => {
      writeFileSync(at('volume', NAME), 'the database');
      const env = { HOME: home, PATH: `${at('bin')}:/usr/bin:/bin` };
      return spawnSync('sh', [at('boardom/deploy/backup.sh')], { env }).status;
    };

    writeFileSync(at('damage'), '');
    assert.notEqual(run(), 0);
    assert.deepEqual(readdirSync(at('boardom-backups')), []);
    assert.deepEqual(readdirSync(at('volume')), [], 'no copy is left where nothing would delete it');

    rmSync(at('damage'));
    writeFileSync(at('kill'), '');
    assert.notEqual(run(), 0);
    assert.deepEqual(
      [readdirSync(at('boardom-backups')), readdirSync(at('volume'))],
      [[], []],
      'nor when it is stopped',
    );
    rmSync(at('kill'));
    const older = Array.from(
      { length: 30 },
      (_, i) => `boardom-2026-11-${String(i + 1).padStart(2, '0')}T03-17-00-000Z.db`,
    );
    for (const name of older) for (const end of ['', '.sha256']) writeFileSync(at('boardom-backups', name + end), 'x');
    assert.equal(run(), 0);
    const kept = [...older.slice(1), NAME];
    assert.deepEqual(readdirSync(at('boardom-backups')).sort(), kept.flatMap((n) => [n, `${n}.sha256`]).sort());
    const hash = createHash('sha256').update('the database').digest('hex');
    assert.equal(readFileSync(at('boardom-backups', `${NAME}.sha256`), 'utf8'), `${hash}  ${NAME}\n`);
    assert.deepEqual(readdirSync(at('volume')), []);
  },
);
