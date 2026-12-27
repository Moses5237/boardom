import assert from 'node:assert/strict';
import { isAbsolute, join, relative } from 'node:path';
import { test } from 'node:test';
import { readConfig } from '../src/config.ts';

test('empty and missing settings are the defaults', () => {
  const missing = readConfig({});
  const empty = readConfig({ BOARDOM_PORT: '', BOARDOM_HTTPS: ' ', BOARDOM_HOST: '', BOARDOM_DATA_DIR: '' });
  // The development secret is new each time.
  assert.deepEqual({ ...empty, secret: null }, { ...missing, secret: null });
  assert.equal(missing.signup, false);
  assert.equal(missing.port, 8788);
  assert.equal(missing.https, false);
});

test('the default folders do not depend on where the server is started', () => {
  assert.ok(isAbsolute(readConfig({}).dataDir));
  assert.equal(relative(import.meta.dirname, readConfig({}).dataDir), join('..', 'data'));
});

test('a yes/no setting reads true/false, 1/0, yes/no and on/off in any case', () => {
  for (const v of ['true', '1', 'YES', ' on ']) assert.equal(readConfig({ ...LIVE, BOARDOM_HTTPS: v }).https, true, v);
  for (const v of ['false', '0', 'No', 'OFF']) assert.equal(readConfig({ ...LIVE, BOARDOM_HTTPS: v }).https, false, v);
});

test('a bad value stops the start and names the variable', () => {
  assert.throws(() => readConfig({ BOARDOM_HTTPS: 'ture' }), /BOARDOM_HTTPS must be true or false/);
  assert.throws(() => readConfig({ BOARDOM_TRUST_PROXY: '2' }), /BOARDOM_TRUST_PROXY must be true or false/);
  for (const v of ['0', '65536', '80a', '-1', '1e3']) {
    assert.throws(() => readConfig({ BOARDOM_PORT: v }), /BOARDOM_PORT must be a port number/, v);
  }
});

const LIVE = {
  BOARDOM_HTTPS: 'true',
  BOARDOM_ORIGIN: 'https://boardom.example',
  BOARDOM_TOKEN_SECRET: Buffer.alloc(32, 7).toString('base64url'),
};
const SMTP = {
  BOARDOM_SMTP_HOST: 'mail',
  BOARDOM_SMTP_USER: 'u',
  BOARDOM_SMTP_PASSWORD: 'p',
  BOARDOM_MAIL_FROM: 'Boardom <no-reply@boardom.example>',
};

test('a live site needs its address and a real secret', () => {
  assert.equal(readConfig(LIVE).origin, 'https://boardom.example');
  for (const v of ['', 'boardom.example', 'http://boardom.example', 'https://boardom.example/']) {
    assert.throws(() => readConfig({ ...LIVE, BOARDOM_ORIGIN: v }), /BOARDOM_ORIGIN must be/, v);
  }
  for (const v of ['', 'short', '$'.repeat(60)]) {
    assert.throws(() => readConfig({ ...LIVE, BOARDOM_TOKEN_SECRET: v }), /BOARDOM_TOKEN_SECRET must be/, v);
  }
});

test('sign-up is closed unless opened, and cannot open on a live site without mail', () => {
  assert.equal(readConfig(LIVE).signup, false);
  assert.throws(() => readConfig({ ...LIVE, BOARDOM_SIGNUP: 'open' }), /BOARDOM_SMTP_HOST is not set/);
  assert.throws(() => readConfig({ BOARDOM_SIGNUP: 'yes' }), /BOARDOM_SIGNUP must be open or closed/);
  assert.equal(readConfig({ ...LIVE, ...SMTP, BOARDOM_SIGNUP: 'open' }).signup, true);
});

test('half-set mail stops the start; the certificate name defaults to the host', () => {
  assert.equal(readConfig(SMTP).smtp?.tlsName, 'mail');
  for (const name of ['BOARDOM_SMTP_USER', 'BOARDOM_SMTP_PASSWORD', 'BOARDOM_MAIL_FROM']) {
    assert.throws(() => readConfig({ ...SMTP, [name]: '' }), new RegExp(`${name} must be set`));
  }
  assert.throws(() => readConfig({ ...SMTP, BOARDOM_MAIL_FROM: 'x@y' }), /BOARDOM_MAIL_FROM must look like/);
});
