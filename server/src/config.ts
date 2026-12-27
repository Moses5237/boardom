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

export function readConfig(env: Env): Config {
  return {
    host: text(env, 'BOARDOM_HOST', '127.0.0.1'),
    port: port(env, 'BOARDOM_PORT', 8788),
    dataDir: resolve(text(env, 'BOARDOM_DATA_DIR', join(ROOT, 'server/data'))),
    webDist: resolve(text(env, 'BOARDOM_WEB_DIST', join(ROOT, 'web/dist'))),
    webRequired: !!env['BOARDOM_WEB_DIST']?.trim(),
    trustProxy: bool(env, 'BOARDOM_TRUST_PROXY', false),
    https: bool(env, 'BOARDOM_HTTPS', false),
  };
}
