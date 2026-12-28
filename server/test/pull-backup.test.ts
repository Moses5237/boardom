import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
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
  '*fi' { '${NAME}'; Get-Content "$dir\\note" }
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
  const backup = 'SQLite format 3 and the rest';
  writeFileSync(join(bin, 'backup'), backup);
  writeFileSync(join(bin, 'note'), `${createHash('sha256').update(backup).digest('hex')}  ${NAME}`);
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

  await t.test('is never replaced by a file that was damaged on the server', () => {
    const good = readFileSync(copy);
    writeFileSync(join(bin, 'backup'), 'garbage');
    assert.equal(run('-Server', 'x').status, 0);
    assert.deepEqual(readFileSync(copy), good);
    // Not even when there is none yet: the older ones stay, and the warning will come.
    rmSync(copy);
    writeFileSync(join(folder, old), good);
    assert.deepEqual(run('-Server', 'x'), { status: 1, touched: false });
    assert.deepEqual(readdirSync(folder), [old]);
    writeFileSync(copy, good);
  });

  await t.test('is not taken for damaged while something else has it open', async () => {
    const good = readFileSync(copy);
    // Old enough to go, and newer than the one before it.
    const locked = 'boardom-2020-02-01T03-17-00-000Z.db.enc';
    for (const name of [old, locked]) writeFileSync(join(folder, name), good);
    rmSync(copy);
    writeFileSync(join(bin, 'down'), '');
    const lock = `$f = [IO.File]::Open('${join(folder, locked)}', 'Open', 'Read', 'Delete'); 'held'; [Console]::In.ReadLine()`;
    const holder = spawn('powershell', ['-NoProfile', '-Command', lock], { stdio: ['pipe', 'pipe', 'inherit'] });
    await once(holder.stdout, 'data');
    const answer = run('-Server', 'x');
    const left = readdirSync(folder);
    holder.stdin.end('\n');
    await once(holder, 'exit');
    assert.deepEqual([answer, left], [{ status: 1, touched: false }, [old, locked]]);
    for (const name of [old, locked]) rmSync(join(folder, name));
    rmSync(join(bin, 'down'));
    writeFileSync(copy, good);
  });

  await t.test('does not count as fresh when the newest backup has no hash noted', () => {
    const note = readFileSync(join(bin, 'note'));
    writeFileSync(join(bin, 'note'), '');
    assert.deepEqual(run('-Server', 'x'), { status: 1, touched: false });
    writeFileSync(join(bin, 'note'), note);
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
