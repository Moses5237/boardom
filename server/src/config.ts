import { randomBytes } from 'node:crypto';
import { join, resolve } from 'node:path';

// The only module that reads the environment. Empty means the default; a bad value stops the start
// with a message naming the variable.

export interface Config {
  host: string;
  port: number;
  dataDir: string;
  webDist: string;
  /** The web folder was named in the settings, so the server must not start without it. */
  webRequired: boolean;
  /** The app is behind Caddy: take the client's address from X-Forwarded-For. */
  trustProxy: boolean;
  /** Served over HTTPS: send Strict-Transport-Security. */
  https: boolean;
  /** The site's address as browsers send it in Origin. A change from anywhere else is refused. */
  origin: string;
  /** Signs access tokens; also the key of the stored codes and limits. */
  secret: Buffer;
  signup: boolean;
  /** Absent: mail is written to the log instead of sent. */
  smtp?: Smtp;
}

export interface Smtp {
  host: string;
  port: number;
  /** The name on the server's certificate, when it isn't the host. */
  tlsName: string;
  user: string;
  password: string;
  /** "Boardom <no-reply@example.org>" */
  from: string;
}

/** The repo's root: the defaults don't depend on the folder the server is started from. */
const ROOT = resolve(import.meta.dirname, '../..');

type Env = Record<string, string | undefined>;

function text(env: Env, name: string, fallback: string): string {
  return env[name]?.trim() || fallback;
}

function bool(env: Env, name: string, fallback: boolean): boolean {
  const raw = env[name]?.trim().toLowerCase();
  if (!raw) return fallback;
  if (['true', '1', 'yes', 'on'].includes(raw)) return true;
  if (['false', '0', 'no', 'off'].includes(raw)) return false;
  throw new Error(`${name} must be true or false, not "${raw}"`);
}

function port(env: Env, name: string, fallback: number): number {
  const raw = env[name]?.trim();
  if (!raw) return fallback;
  const n = Number(raw);
  if (!/^\d+$/.test(raw) || n < 1 || n > 65535) {
    throw new Error(`${name} must be a port number from 1 to 65535, not "${raw}"`);
  }
  return n;
}

function readOrigin(env: Env, https: boolean): string {
  const raw = text(env, 'BOARDOM_ORIGIN', https ? '' : 'http://localhost:5174');
  const url = URL.parse(raw);
  if (url?.origin !== raw || (https && url.protocol !== 'https:')) {
    throw new Error(`BOARDOM_ORIGIN must be the site's address, like https://example.org, not "${raw}"`);
  }
  return raw;
}

const SECRET_BYTES = 32;

function readSecret(env: Env, https: boolean): Buffer {
  const raw = text(env, 'BOARDOM_TOKEN_SECRET', '');
  // On a development machine a new one each start will do: it only signs everyone out.
  if (!raw && !https) return randomBytes(SECRET_BYTES);
  const secret = Buffer.from(raw, 'base64url');
  if (!/^[\w-]+$/.test(raw) || secret.length < SECRET_BYTES) {
    throw new Error(`BOARDOM_TOKEN_SECRET must be at least ${SECRET_BYTES} random bytes in base64url`);
  }
  return secret;
}

function readSignup(env: Env): boolean {
  const raw = text(env, 'BOARDOM_SIGNUP', 'closed');
  if (raw !== 'open' && raw !== 'closed') throw new Error(`BOARDOM_SIGNUP must be open or closed, not "${raw}"`);
  return raw === 'open';
}

/** Also used alone by send-alert.ts: a mistake in another setting must not stop the warning about it. */
export function readSmtp(env: Env): Smtp | undefined {
  const host = text(env, 'BOARDOM_SMTP_HOST', '');
  if (!host) return undefined;
  const required = (name: string) => {
    const value = text(env, name, '');
    if (!value) throw new Error(`${name} must be set, since BOARDOM_SMTP_HOST is`);
    return value;
  };
  const from = required('BOARDOM_MAIL_FROM');
  if (!/^[\x20-\x7e]+ <[^\s@<>]+@[^\s@<>]+>$/.test(from)) {
    throw new Error(`BOARDOM_MAIL_FROM must look like: Boardom <no-reply@example.org>, not "${from}"`);
  }
  return {
    host,
    port: port(env, 'BOARDOM_SMTP_PORT', 587),
    tlsName: text(env, 'BOARDOM_SMTP_TLS_NAME', host),
    user: required('BOARDOM_SMTP_USER'),
    password: required('BOARDOM_SMTP_PASSWORD'),
    from,
  };
}

export function readConfig(env: Env): Config {
  const https = bool(env, 'BOARDOM_HTTPS', false);
  const signup = readSignup(env);
  const smtp = readSmtp(env);
  if (https && signup && !smtp) {
    throw new Error('BOARDOM_SIGNUP is open but BOARDOM_SMTP_HOST is not set: nobody could get their code');
  }
  return {
    host: text(env, 'BOARDOM_HOST', '127.0.0.1'),
    port: port(env, 'BOARDOM_PORT', 8788),
    dataDir: resolve(text(env, 'BOARDOM_DATA_DIR', join(ROOT, 'server/data'))),
    webDist: resolve(text(env, 'BOARDOM_WEB_DIST', join(ROOT, 'web/dist'))),
    webRequired: !!env['BOARDOM_WEB_DIST']?.trim(),
    trustProxy: bool(env, 'BOARDOM_TRUST_PROXY', false),
    https,
    origin: readOrigin(env, https),
    secret: readSecret(env, https),
    signup,
    ...(smtp && { smtp }),
  };
}
