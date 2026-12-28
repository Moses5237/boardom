import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../../deploy/pull-backup.ps1', import.meta.url));
const NAME = 'boardom-2026-12-27T03-17-00-000Z.db';

/** Stands in for the server: answers the script's three commands from the file `backup`. */
const SSH = `$dir = Split-Path $PSCommandPath
if (Test-Path "$dir\\down") { exit 255 }
$bytes = [IO.File]::ReadAllBytes("$dir\\backup")
switch -Wildcard ($args[-1]) {
  '*sha256sum' { (Get-FileHash "$dir\\backup" -Algorithm SHA256).Hash.ToLower() + '  ${NAME}' }
  'base64*' { [Convert]::ToBase64String($bytes) }
  'touch*' { 'x' | Set-Content "$dir\\touched" }
}
exit 0
`;

test('the second copy', { skip: process.platform !== 'win32' }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'boardom-pull-'));
  t.after(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  const [bin, folder] = [join(dir, 'bin'), join(dir, 'copies')];
  for (const path of [bin, folder]) mkdirSync(path);
  writeFileSync(join(bin, 'ssh.ps1'), SSH);
  writeFileSync(join(bin, 'backup'), 'SQLite format 3 and the rest');
  const run = (...args: string[]) => {
    rmSync(join(bin, 'touched'), { force: true });
    // Windows takes PATH in any case, a copy of the environment does not: with two, the real ssh would run.
    const others = Object.entries(process.env).filter(([name]) => name.toUpperCase() !== 'PATH');
    const env = { ...Object.fromEntries(others), PATH: `${bin};${process.env['PATH'] ?? ''}` };
    const all = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', SCRIPT, '-Folder', folder, ...args];
    const { status } = spawnSync('powershell', all, { env });
    return { status, touched: existsSync(join(bin, 'touched')) };
  };
  const copy = join(folder, `${NAME}.enc`);
  const old = 'boardom-2020-01-01T03-17-00-000Z.db.enc';

  await t.test('is encrypted and opens again as the same file', () => {
    assert.deepEqual(run('-Server', 'x'), { status: 0, touched: true });
    assert.equal(readFileSync(copy).includes('SQLite'), false);
    assert.equal(run('-Open', copy, '-To', join(dir, 'opened')).status, 0);
    assert.deepEqual(readFileSync(join(dir, 'opened')), readFileSync(join(bin, 'backup')));
  });

  await t.test('is fetched again when it is damaged', () => {
    writeFileSync(copy, '');
    assert.equal(run('-Server', 'x').status, 0);
    assert.notEqual(readFileSync(copy).length, 0);
  });

  await t.test('is not replaced when the file on the server has changed', () => {
    const good = readFileSync(copy);
    writeFileSync(join(bin, 'backup'), 'SQLite form');
    assert.deepEqual(run('-Server', 'x'), { status: 1, touched: false });
    assert.deepEqual(readFileSync(copy), good);
  });

  await t.test('loses its old ones even when the server is away, but never the newest that opens', () => {
    writeFileSync(join(bin, 'down'), '');
    const older = 'boardom-2019-01-01T03-17-00-000Z.db.enc';
    for (const name of [old, older]) copyFileSync(copy, join(folder, name));
    writeFileSync(join(folder, `${old}.part`), 'x');
    assert.deepEqual(run('-Server', 'x'), { status: 1, touched: false });
    assert.deepEqual(readdirSync(folder), [`${NAME}.enc`]);

    for (const name of [old, older]) copyFileSync(copy, join(folder, name));
    writeFileSync(copy, '');
    run('-Server', 'x');
    assert.deepEqual(readdirSync(folder), [old, `${NAME}.enc`]);
    for (const name of [old, older]) writeFileSync(join(folder, name), 'damaged');
    run('-Server', 'x');
    assert.equal(readdirSync(folder).length, 3, 'with none that opens, nothing is deleted');
  });
});
