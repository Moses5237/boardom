import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { connect } from 'node:net';
import type { Socket } from 'node:net';
import { createInterface } from 'node:readline';
import type { Interface } from 'node:readline';
import { connect as connectTls } from 'node:tls';
import type { Smtp } from './config.ts';
import type { Mail } from './mails.ts';

export type Mailer = (to: string, mail: Mail) => Promise<void>;

// A small SMTP client, since the app sends only short text to its own mail server: STARTTLS (or TLS
// from the start on port 465) with the certificate checked, and no password before it.

const TIMEOUT_MS = 20_000;

const addressOf = (from: string) => /<([^>]+)>$/.exec(from)?.[1] ?? from;

export function message(from: string, to: string, mail: Mail, date: Date): string {
  const body = Buffer.from(mail.text.replace(/\r?\n/g, '\r\n')).toString('base64');
  return [
    `From: ${from}`,
    `To: ${to}`,
    `Subject: ${mail.subject}`,
    `Date: ${date.toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: <${randomUUID()}@${addressOf(from).split('@')[1] ?? 'localhost'}>`,
    'Auto-Submitted: auto-generated',
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    '',
    ...(body.match(/.{1,76}/g) ?? []),
    '',
  ].join('\r\n');
}

class Connection {
  private socket: Socket;
  private lines: Interface;
  private replies: AsyncIterator<string>;

  constructor(socket: Socket) {
    this.socket = socket;
    [this.lines, this.replies] = this.read();
  }

  private read(): [Interface, AsyncIterator<string>] {
    const lines = createInterface({ input: this.socket, crlfDelay: Infinity });
    return [lines, lines[Symbol.asyncIterator]()];
  }

  /** Waits for a whole reply with this code. The text of a refusal is not kept: it can hold the address. */
  async expect(code: number): Promise<string> {
    let all = '';
    for (;;) {
      const next = await this.replies.next();
      if (next.done) throw this.socket.errored ?? new Error('the mail server closed the connection');
      all += `${next.value}\n`;
      if (/^\d{3}-/.test(next.value)) continue;
      if (next.value.startsWith(String(code))) return all;
      throw new Error(`the mail server answered ${next.value.slice(0, 3)}, not ${code}`);
    }
  }

  async command(line: string, code: number): Promise<string> {
    this.socket.write(`${line}\r\n`);
    return this.expect(code);
  }

  async startTls(name: string): Promise<void> {
    this.lines.close();
    this.socket.removeAllListeners('data');
    const secure = connectTls({ socket: this.socket, servername: name });
    watch(secure);
    await once(secure, 'secureConnect');
    this.socket = secure;
    [this.lines, this.replies] = this.read();
  }

  close(): void {
    this.lines.close();
    this.socket.destroy();
  }
}

/** A socket always has an error listener, or a dropped connection would end the process. */
function watch(socket: Socket): void {
  socket.on('error', () => undefined);
  socket.setTimeout(TIMEOUT_MS, () => socket.destroy(new Error('the mail server took too long')));
}

export function smtpMailer(smtp: Smtp): Mailer {
  return async (to, mail) => {
    if (/[\s<>]/.test(to)) throw new Error('not an email address');
    const { host, port, tlsName } = smtp;
    const direct = port === 465;
    const socket = direct ? connectTls({ host, port, servername: tlsName }) : connect({ host, port });
    watch(socket);
    const server = new Connection(socket);
    try {
      const hello = `EHLO ${addressOf(smtp.from).split('@')[1] ?? 'localhost'}`;
      await server.expect(220);
      const offers = await server.command(hello, 250);
      if (!direct) {
        if (!/STARTTLS/i.test(offers)) throw new Error('the mail server offers no TLS; the password is not sent');
        await server.command('STARTTLS', 220);
        await server.startTls(tlsName);
        await server.command(hello, 250);
      }
      const login = Buffer.from(`\0${smtp.user}\0${smtp.password}`).toString('base64');
      await server.command(`AUTH PLAIN ${login}`, 235);
      await server.command(`MAIL FROM:<${addressOf(smtp.from)}>`, 250);
      await server.command(`RCPT TO:<${to}>`, 250);
      await server.command('DATA', 354);
      // No line can start with a dot: the headers are ours and the body is base64.
      await server.command(`${message(smtp.from, to, mail, new Date())}.`, 250);
    } finally {
      server.close();
    }
  };
}
