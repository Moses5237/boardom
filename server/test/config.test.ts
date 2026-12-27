import assert from 'node:assert/strict';
import { isAbsolute, join, relative } from 'node:path';
import { test } from 'node:test';
import { readConfig } from '../src/config.ts';

test('empty and missing settings are the defaults', () => {
  const missing = readConfig({});
  const empty = readConfig({ BOARDOM_PORT: '', BOARDOM_HTTPS: ' ', BOARDOM_HOST: '', BOARDOM_DATA_DIR: '' });
  assert.deepEqual(empty, missing);
  assert.equal(missing.port, 8788);
  assert.equal(missing.https, false);
});

test('the default folders do not depend on where the server is started', () => {
  assert.ok(isAbsolute(readConfig({}).dataDir));
  assert.equal(relative(import.meta.dirname, readConfig({}).dataDir), join('..', 'data'));
});

test('a yes/no setting reads true/false, 1/0, yes/no and on/off in any case', () => {
  for (const v of ['true', '1', 'YES', ' on ']) assert.equal(readConfig({ BOARDOM_HTTPS: v }).https, true, v);
  for (const v of ['false', '0', 'No', 'OFF']) assert.equal(readConfig({ BOARDOM_HTTPS: v }).https, false, v);
});

test('a bad value stops the start and names the variable', () => {
  assert.throws(() => readConfig({ BOARDOM_HTTPS: 'ture' }), /BOARDOM_HTTPS must be true or false/);
  assert.throws(() => readConfig({ BOARDOM_TRUST_PROXY: '2' }), /BOARDOM_TRUST_PROXY must be true or false/);
  for (const v of ['0', '65536', '80a', '-1', '1e3']) {
    assert.throws(() => readConfig({ BOARDOM_PORT: v }), /BOARDOM_PORT must be a port number/, v);
  }
});
