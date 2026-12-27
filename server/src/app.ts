import { existsSync } from 'node:fs';
import { statfs } from 'node:fs/promises';
import { join } from 'node:path';
import fastifyStatic from '@fastify/static';
import Fastify from 'fastify';
import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ApiError, Health } from '../../shared/src/api.ts';
import type { Config } from './config.ts';
import type { Db } from './db.ts';
import { fail } from './http.ts';

const BODY_LIMIT = 64 * 1024;
/** Below this SQLite's next checkpoint or backup may fail, so health says so while writes still work. */
const MIN_FREE_BYTES = 200 * 1024 * 1024;

const CSP = [
  "default-src 'self'",
  "img-src 'self' data:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

/** A request must have arrived whole within this. Fastify's own default is no limit. */
const REQUEST_TIMEOUT_MS = 30_000;

export interface AppOptions {
  config: Config;
  db: Db;
  /** Where the log goes; no log when absent. */
  logStream?: { write(line: string): void };
  freeBytes?: (dir: string) => Promise<number>;
}

async function diskFree(dir: string): Promise<number> {
  const s = await statfs(dir);
  return s.bavail * s.bsize;
}

function securityHeaders(config: Config): Record<string, string> {
  return {
    'content-security-policy': CSP,
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'cross-origin-opener-policy': 'same-origin',
    'cache-control': 'no-store', // the web app's files set their own
    ...(config.https ? { 'strict-transport-security': 'max-age=31536000' } : {}),
  };
}

const BAD_REQUEST: ApiError = { error: 'bad_request', message: 'The request is not valid.' };

function onError(err: FastifyError, req: FastifyRequest, reply: FastifyReply): FastifyReply {
  const status = err.statusCode ?? 500;
  if (status >= 500) {
    req.log.error({ err }, 'request failed');
    return fail(reply, 500, 'internal', 'Something went wrong. Try again.');
  }
  if (status === 413) return fail(reply, 413, 'too_large', 'That is too large to send.');
  if (status === 415) return fail(reply, 415, 'unsupported_type', 'Send JSON.');
  return fail(reply, status, BAD_REQUEST.error, BAD_REQUEST.message);
}

/** Stops taking requests and waits for those under way, but no longer than `graceMs`. */
export async function closeWithin(app: FastifyInstance, graceMs: number): Promise<void> {
  const timer = setTimeout(() => {
    app.log.warn('stopping: ending the connections still open');
    app.server.closeAllConnections();
  }, graceMs);
  try {
    await app.close();
  } finally {
    clearTimeout(timer);
  }
}

export function buildApp({ config, db, logStream, freeBytes = diskFree }: AppOptions): FastifyInstance {
  const headers = securityHeaders(config);
  const app = Fastify({
    logger: logStream && {
      stream: logStream,
      // No query string, headers or address (Caddy's log has the address).
      serializers: { req: (req) => ({ method: req.method, path: req.url.split('?')[0] }) },
    },
    trustProxy: config.trustProxy,
    bodyLimit: BODY_LIMIT,
    requestTimeout: REQUEST_TIMEOUT_MS,
    // While stopping, a request on an open connection is answered as usual rather than with
    // Fastify's own 503, which has another shape. The database closes after the last one.
    return503OnClosing: false,
    // An address that can't be decoded never reaches the hooks or the error handler below.
    frameworkErrors: (err, req, reply) => {
      onError(err, req, reply.headers(headers));
    },
    // Not HTTP at all, so there is no reply object: written by hand.
    clientErrorHandler: (_err, socket) => {
      if (!socket.writable) {
        socket.destroy();
        return;
      }
      const body = JSON.stringify(BAD_REQUEST);
      const lines = Object.entries({
        ...headers,
        'content-type': 'application/json; charset=utf-8',
        'content-length': String(Buffer.byteLength(body)),
        connection: 'close',
      }).map(([name, value]) => `${name}: ${value}`);
      socket.end(['HTTP/1.1 400 Bad Request', ...lines, '', body].join('\r\n'));
    },
  });

  app.addHook('onRequest', async (_req, reply) => {
    reply.headers(headers);
  });
  app.setErrorHandler(onError);

  app.get('/api/health', async (req, reply): Promise<Health | FastifyReply> => {
    try {
      db.prepare('SELECT count(*) FROM sqlite_schema').get();
    } catch (err) {
      req.log.error({ err }, 'health: the database does not answer');
      return fail(reply, 503, 'database', 'The database does not answer.');
    }
    if ((await freeBytes(config.dataDir)) < MIN_FREE_BYTES) {
      req.log.error('health: the disk is nearly full');
      return fail(reply, 503, 'disk_low', 'The disk is nearly full.');
    }
    return { ok: true };
  });

  const hasWeb = existsSync(join(config.webDist, 'index.html'));
  if (!hasWeb && config.webRequired) {
    throw new Error(`BOARDOM_WEB_DIST has no index.html: ${config.webDist}. Run npm run build first.`);
  }
  if (!hasWeb) app.log.warn('no web build: only the API is served');
  if (hasWeb) {
    app.register(fastifyStatic, {
      root: config.webDist,
      cacheControl: false,
      setHeaders(reply, path) {
        // Vite puts a content hash in the names under assets/, so those never change.
        const hashed = /[\\/]assets[\\/]/.test(path);
        reply.header('cache-control', hashed ? 'public, max-age=31536000, immutable' : 'no-cache');
      },
    });
  }

  app.setNotFoundHandler((req, reply) => {
    const path = req.url.split('?')[0] ?? '';
    // The web app's own addresses (a board, a card) are all index.html. An address with a file's
    // ending is a file that isn't there.
    const read = req.method === 'GET' || req.method === 'HEAD';
    const page = read && !/^\/api(\/|$)/.test(path) && !/\.[^/]*$/.test(path);
    if (hasWeb && page) return reply.sendFile('index.html');
    return fail(reply, 404, 'not_found', 'Not found.');
  });

  return app;
}
