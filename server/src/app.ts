import { existsSync } from 'node:fs';
import { statfs } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import Fastify from 'fastify';
import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ApiError, Health, Site } from '../../shared/src/api.ts';
import type { Config } from './config.ts';
import type { Db } from './db.ts';
import { fail, Refusal } from './http.ts';
import type { Ctx } from './http.ts';
import { network } from './limits.ts';
import { liveOn, CLOSE_MS, MAX_MESSAGE } from './live.ts';
import { smtpMailer } from './mail.ts';
import type { Mailer } from './mail.ts';
import type { Mail } from './mails.ts';
import { Busy, hashPassword } from './passwords.ts';
import { authRoutes } from './routes/auth.ts';
import { boardRoutes } from './routes/boards.ts';
import { cardRoutes } from './routes/cards.ts';
import { commentRoutes } from './routes/comments.ts';
import { memberRoutes } from './routes/members.ts';
import { profileRoutes } from './routes/profile.ts';

const BODY_LIMIT = 64 * 1024;
/** Below this SQLite's next checkpoint or backup may fail, so health says so while writes still work. */
const MIN_FREE_BYTES = 200 * 1024 * 1024;

const LIVE = '/api/live';
const isLive = ({ url }: { url?: string }) => url?.split('?')[0] === LIVE;

const cspFor = (origin: string) =>
  [
    "default-src 'self'",
    // Older Safaris don't count a WebSocket to the same address as 'self'.
    `connect-src 'self' ${origin.replace(/^http/, 'ws')}`,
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
  now?: () => number;
  /** Told of each route as it is added. */
  onRoute?: (method: string, url: string) => void;
  /** Replaces the one the settings describe. */
  mailer?: Mailer;
  /** How long after their last page closed someone is away. */
  awayAfterMs?: number;
  /** Replaces the real, slow one. */
  hash?: (password: string) => Promise<string>;
}

async function diskFree(dir: string): Promise<number> {
  const s = await statfs(dir);
  return s.bavail * s.bsize;
}

function securityHeaders(config: Config): Record<string, string> {
  return {
    'content-security-policy': cspFor(config.origin),
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'cross-origin-opener-policy': 'same-origin',
    'cache-control': 'no-store', // the web app's files set their own
    ...(config.https ? { 'strict-transport-security': 'max-age=31536000' } : {}),
  };
}

const BAD_REQUEST: ApiError = { error: 'bad_request', message: 'Couldn’t do that. Reload the page and try again.' };
const TOO_LARGE: ApiError = { error: 'too_large', message: 'That’s too long' };

/** What Node's own reading errors are answered with; anything else is a bad request. */
const CLIENT_ERRORS: Partial<Record<string, [status: string, answer: ApiError]>> = {
  ERR_HTTP_REQUEST_TIMEOUT: ['408 Request Timeout', { error: 'too_slow', message: 'That took too long. Try again.' }],
  HPE_HEADER_OVERFLOW: ['431 Request Header Fields Too Large', TOO_LARGE],
};

function onError(err: FastifyError | Refusal, req: FastifyRequest, reply: FastifyReply): FastifyReply {
  if (err instanceof Refusal) {
    if (err.retryAfterMs) reply.header('retry-after', Math.ceil(err.retryAfterMs / 1000));
    return fail(reply, err.statusCode, err.code, err.message);
  }
  if (err instanceof Busy) {
    req.log.warn('busy: too many password checks');
    return fail(reply.header('retry-after', 5), 503, 'busy', 'Boardom is busy. Try again in a moment.');
  }
  const status = err.statusCode ?? 500;
  if (status >= 500) {
    req.log.error({ err }, 'request failed');
    return fail(reply, 500, 'internal', 'Couldn’t do that. Try again.');
  }
  if (status === 413) return fail(reply, 413, TOO_LARGE.error, TOO_LARGE.message);
  if (status === 415) return fail(reply, 415, 'unsupported_type', 'Send JSON');
  return fail(reply, status, BAD_REQUEST.error, BAD_REQUEST.message);
}

/** Whether there is a built web app to serve. Throws when the settings name one that isn't there. */
export function hasWebBuild(config: Config): boolean {
  if (existsSync(join(config.webDist, 'index.html'))) return true;
  if (!config.webRequired) return false;
  throw new Error(`BOARDOM_WEB_DIST has no index.html: ${config.webDist}. Run npm run build first.`);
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

/** How long stopping waits for mail being sent. With index.ts's 5 seconds, inside Docker's 10. */
const MAIL_GRACE_MS = 3000;

export function buildApp(options: AppOptions): FastifyInstance {
  const { config, db, logStream, freeBytes = diskFree, now = Date.now, hash = hashPassword } = options;
  const headers = securityHeaders(config);
  const app = Fastify({
    logger: logStream && {
      stream: logStream,
      // No query string, headers or address (Caddy's log has the address). Nor which picture: its id opens it.
      serializers: {
        req: (req) => ({
          method: req.method,
          path: req.url.split('?')[0]?.replace(/^\/api\/pictures\/.*/, '/api/pictures/…'),
        }),
      },
    },
    // Wrong types are refused, not turned into the right one.
    ajv: { customOptions: { coerceTypes: false } },
    // Only from an address inside the server: past Caddy, the header is whatever the client wrote.
    trustProxy: config.trustProxy && 'loopback, uniquelocal',
    bodyLimit: BODY_LIMIT,
    requestTimeout: REQUEST_TIMEOUT_MS,
    // While stopping, a request on an open connection is answered as usual rather than with
    // Fastify's own 503, which has another shape. The database closes after the last one.
    return503OnClosing: false,
    // An address that can't be decoded never reaches the hooks or the error handler below.
    frameworkErrors: (err, req, reply) => {
      onError(err, req, reply.headers(headers));
    },
    // Node answers these two by itself, without our headers: taken over below.
    // Only the live address becomes a WebSocket: the plugin below would take one on any address.
    http: { requireHostHeader: false, shouldUpgradeCallback: isLive },
    // Not HTTP, or too slow or too long to read, so there is no reply object: written by hand.
    clientErrorHandler: (err, socket) => {
      if (!socket.writable) {
        socket.destroy();
        return;
      }
      const [status, answer] = CLIENT_ERRORS[err.code] ?? ['400 Bad Request', BAD_REQUEST];
      const body = JSON.stringify(answer);
      const lines = Object.entries({
        ...headers,
        'content-type': 'application/json; charset=utf-8',
        'content-length': String(Buffer.byteLength(body)),
        connection: 'close',
      }).map(([name, value]) => `${name}: ${value}`);
      // Ending closes only our side; a client that keeps its own open would hold the connection.
      socket.end([`HTTP/1.1 ${status}`, ...lines, '', body].join('\r\n'), () => socket.destroy());
    },
  });
  app.server.on('checkExpectation', (_req: IncomingMessage, res: ServerResponse) => {
    const answer: ApiError = { error: 'bad_expectation', message: BAD_REQUEST.message };
    const body = JSON.stringify(answer);
    res
      .writeHead(417, {
        ...headers,
        'content-type': 'application/json; charset=utf-8',
        'content-length': Buffer.byteLength(body),
      })
      .end(body);
  });

  app.addHook('onRoute', ({ method, url }) => {
    for (const m of [method].flat()) options.onRoute?.(m, url);
  });

  app.addHook('onRequest', async (req, reply) => {
    reply.headers(headers);
    // Stricter than HTTP, which lets old versions leave it out: every real client sends it.
    if (!req.headers.host) return fail(reply, 400, BAD_REQUEST.error, BAD_REQUEST.message);
    // Browsers send Origin with every change, and a page can't forge it.
    const changes = req.method !== 'GET' && req.method !== 'HEAD';
    if ((changes || isLive(req)) && req.headers.origin !== config.origin) {
      return fail(reply, 403, 'bad_origin', 'This request did not come from Boardom');
    }
    return undefined;
  });
  // Node keeps the connection of a request for a WebSocket open for us, also when the answer was no.
  app.addHook('onResponse', (req, _reply, next) => {
    if (req.headers.upgrade && isLive(req)) req.raw.socket.destroy();
    next();
  });
  app.setErrorHandler(onError);

  app.get('/api/health', async (req, reply): Promise<Health | FastifyReply> => {
    try {
      db.prepare('SELECT count(*) FROM sqlite_schema').get();
    } catch (err) {
      req.log.error({ err }, 'health: the database does not answer');
      return fail(reply, 503, 'database', 'The database does not answer');
    }
    if ((await freeBytes(config.dataDir)) < MIN_FREE_BYTES) {
      req.log.error('health: the disk is nearly full');
      return fail(reply, 503, 'disk_low', 'The disk is nearly full');
    }
    return { ok: true };
  });

  app.get('/api/site', (): Site => ({ signup: config.signup }));

  const mailer = options.mailer ?? (config.smtp ? smtpMailer(config.smtp) : logMailer);
  function logMailer(to: string, mail: Mail): Promise<void> {
    // The code itself only on a development machine: on a real site the log must not open accounts.
    if (config.https) app.log.error('mail is not set up: nothing was sent');
    else app.log.info({ to: `${to.slice(0, 1)}…`, ...mail }, 'mail is not set up: not sent');
    return Promise.resolve();
  }
  const live = liveOn({ db, secret: config.secret, now, awayAfterMs: options.awayAfterMs, log: app.log });
  const sending = new Set<Promise<void>>();
  const ctx: Ctx = {
    config,
    db,
    now,
    hash,
    live,
    mail(to, mail) {
      const sent = mailer(to, mail)
        .catch((err: unknown) => {
          app.log.error({ err }, 'mail was not sent');
        })
        .finally(() => sending.delete(sent));
      sending.add(sent);
    },
  };
  app.addHook('onClose', async () => {
    await Promise.race([Promise.all(sending), sleep(MAIL_GRACE_MS, undefined, { ref: false })]);
  });
  authRoutes(app, ctx);
  boardRoutes(app, ctx);
  cardRoutes(app, ctx);
  memberRoutes(app, ctx);
  commentRoutes(app, ctx);
  profileRoutes(app, ctx);
  // Its types don't know `closeTimeout` yet.
  const limits = { maxPayload: MAX_MESSAGE, closeTimeout: CLOSE_MS };
  app.register(fastifyWebsocket, {
    options: limits,
    // A browser that vanished, or sent too much.
    errorHandler: (err, socket) => {
      app.log.info({ code: (err as NodeJS.ErrnoException).code }, 'live: a connection broke');
      socket.terminate();
    },
    preClose(this: FastifyInstance, stopped: () => void) {
      live.close(this.websocketServer.clients);
      stopped();
    },
  });
  app.register((scope, _options, ready) => {
    scope.route({
      method: 'GET',
      url: LIVE,
      handler: (_req, reply) => fail(reply, 404, 'not_found', 'Not found'),
      wsHandler: (socket, req) => {
        live.connect(socket, network(req.ip));
      },
    });
    ready();
  });

  const hasWeb = hasWebBuild(config);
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
    return fail(reply, 404, 'not_found', 'Not found');
  });

  return app;
}
