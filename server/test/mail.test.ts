import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import type { AddressInfo, Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { setDefaultCACertificates, TLSSocket } from 'node:tls';
import { message, smtpMailer } from '../src/mail.ts';
import { signupCode } from '../src/mails.ts';

const FROM = 'Boardom <no-reply@boardom.example>';

/** A mail server for one test: STARTTLS with a certificate for "mail.test", or without TLS. */
async function fakeServer(t: TestContext, options: { tls?: boolean; refuse?: string } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'boardom-mail-'));
  const file = (name: string) => join(dir, name);
  const args = ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=mail.test'];
  const names = ['-addext', 'subjectAltName=DNS:mail.test'];
  execFileSync('openssl', [...args, ...names, '-keyout', file('key.pem'), '-out', file('cert.pem')], {
    stdio: 'ignore',
    env: { ...process.env, MSYS_NO_PATHCONV: '1' },
  });
  const [key, cert] = [readFileSync(file('key.pem')), readFileSync(file('cert.pem'))];
  rmSync(dir, { recursive: true });
  setDefaultCACertificates([cert]);

  const heard: { secure: boolean; line: string }[] = [];
  const talk = (socket: Socket, secure: boolean) => {
    let data = false;
    let rest = '';
    socket.on('error', () => undefined);
    const onData = (chunk: Buffer) => {
      const lines = (rest + String(chunk)).split('\r\n');
      rest = lines.pop() ?? '';
      for (const line of lines) {
        heard.push({ secure, line });
        if (data) {
          if (line !== '.') continue;
          data = false;
          socket.write('250 taken\r\n');
        } else if (options.refuse && line.startsWith(options.refuse)) {
          socket.write('550 no such person ada@example.org\r\n');
        } else if (line.startsWith('EHLO')) {
          socket.write(options.tls === false || secure ? '250 hello\r\n' : '250-hello\r\n250 STARTTLS\r\n');
        } else if (line === 'STARTTLS') {
          socket.off('data', onData);
          socket.write('220 go on\r\n');
          talk(new TLSSocket(socket, { isServer: true, key, cert }), true);
        } else if (line === 'DATA') {
          data = true;
          socket.write('354 go on\r\n');
        } else {
          socket.write(line.startsWith('AUTH') ? '235 welcome\r\n' : '250 fine\r\n');
        }
      }
    };
    socket.on('data', onData);
  };
  const server = createServer((socket) => {
    socket.write('220 mail.test\r\n');
    talk(socket, false);
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const { port } = server.address() as AddressInfo;
  return { heard, smtp: { host: '127.0.0.1', port, tlsName: 'mail.test', user: 'app', password: 'pw', from: FROM } };
}

test('a mail goes out over TLS, with nothing but the greeting before it', async (t) => {
  const { heard, smtp } = await fakeServer(t);
  await smtpMailer(smtp)('ada@example.org', signupCode('012345'));
  assert.deepEqual(
    heard.filter((h) => !h.secure).map((h) => h.line),
    ['EHLO boardom.example', 'STARTTLS'],
  );
  const lines = heard.map((h) => h.line);
  assert.ok(lines.includes(`AUTH PLAIN ${Buffer.from('\0app\0pw').toString('base64')}`));
  assert.ok(lines.includes('MAIL FROM:<no-reply@boardom.example>'));
  assert.ok(lines.includes('RCPT TO:<ada@example.org>'));
  assert.ok(lines.includes('Subject: 012345 is your Boardom code'));
  assert.equal(lines.at(-1), '.');
});

test('a server without TLS never gets the password', async (t) => {
  const { heard, smtp } = await fakeServer(t, { tls: false });
  await assert.rejects(smtpMailer(smtp)('ada@example.org', signupCode('1')), /offers no TLS/);
  assert.ok(!heard.some((h) => h.line.startsWith('AUTH')));
});

test('a certificate for another name is refused before the password', async (t) => {
  const { heard, smtp } = await fakeServer(t);
  await assert.rejects(
    smtpMailer({ ...smtp, tlsName: 'other.test' })('ada@example.org', signupCode('1')),
    /other\.test/,
  );
  assert.ok(!heard.some((h) => h.line.startsWith('AUTH')));
});

test('a refusal is reported without the address, and an unreachable server fails the send', async (t) => {
  const { smtp } = await fakeServer(t, { refuse: 'RCPT' });
  await assert.rejects(smtpMailer(smtp)('ada@example.org', signupCode('1')), {
    message: 'the mail server answered 550, not 250',
  });
  await assert.rejects(smtpMailer({ ...smtp, port: 1 })('ada@example.org', signupCode('1')), /ECONNREFUSED/);
});

test('an address cannot add a line to the conversation', async (t) => {
  const { heard, smtp } = await fakeServer(t);
  await assert.rejects(smtpMailer(smtp)('a@b.c>\r\nRCPT TO:<x@y.z', signupCode('1')), /not an email address/);
  assert.equal(heard.length, 0);
});

test('the message is plain text in base64 with short lines', () => {
  const text = message(FROM, 'ada@example.org', { subject: 'S', text: `.start\n${'é'.repeat(200)}\n` }, new Date(0));
  const [head = '', body = ''] = text.split('\r\n\r\n');
  assert.match(head, /^Date: Thu, 01 Jan 1970 00:00:00 \+0000$/m);
  assert.ok(body.split('\r\n').every((line) => line.length <= 76 && !line.startsWith('.')));
  assert.equal(Buffer.from(body, 'base64').toString(), `.start\r\n${'é'.repeat(200)}\r\n`);
});
