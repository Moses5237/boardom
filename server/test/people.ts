import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { TestContext } from 'node:test';
import type { ApiError, Board, Role } from '../../shared/src/api.ts';
import { buildApp } from '../src/app.ts';
import { readConfig } from '../src/config.ts';
import { openDb, tx } from '../src/db.ts';
import { HOUR } from '../src/limits.ts';
import { startSession } from '../src/sessions.ts';

export const ORIGIN = 'http://localhost:5174';

interface Reply<T> {
  status: number;
  body: T;
}

export type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/** In place of 10 seconds. Long enough for a slow PC to connect again. */
export const AWAY_AFTER_MS = 1000;

/** A server, and people who are already logged in. */
export function setUp(t: TestContext, webDist?: string) {
  const db = openDb(':memory:');
  const config = { ...readConfig({}), ...(webDist && { webDist }) };
  const clock = { now: Date.UTC(2027, 0, 1) };
  const routes: string[] = [];
  const app = buildApp({
    config,
    db,
    now: () => clock.now,
    awayAfterMs: AWAY_AFTER_MS,
    logStream: { write: () => undefined },
    onRoute: (method, url) => routes.push(`${method} ${url}`),
  });
  t.after(async () => {
    await app.close();
    db.close();
  });

  function person(name: string) {
    const id = randomUUID();
    db.prepare('INSERT INTO users (id, email, name, password_hash, created_at) VALUES (?, ?, ?, ?, 0)').run(
      id,
      `${name}@example.org`,
      name,
      'no hash',
    );
    const freshSession = () => tx(db, () => startSession(db, config.secret, id, clock.now));
    const freshToken = (now: number) => tx(db, () => startSession(db, config.secret, id, now)).session;
    const token = freshToken(clock.now + 10 * HOUR).accessToken;
    async function send<T = ApiError>(method: Method, url: string, body?: object): Promise<Reply<T>> {
      const res = await app.inject({
        method,
        url: `/api/${url}`,
        ...(body && { payload: body }),
        headers: { origin: ORIGIN, authorization: `Bearer ${token}` },
      });
      return { status: res.statusCode, body: (res.body ? res.json() : undefined) as T };
    }
    const make = async (url: string, title: string, newId: string = randomUUID()) => {
      const { status } = await send('POST', url, { id: newId, title });
      assert.equal(status, 201);
      return newId;
    };
    const board = async (boardId: string) => (await send<Board>('GET', `boards/${boardId}`)).body;
    /** The board as text: "To do: a b | Done: c". */
    const look = async (boardId: string) =>
      (await board(boardId)).lists.map((l) => [`${l.title}:`, ...l.cards.map((c) => c.title)].join(' ')).join(' | ');
    return { id, token, freshToken, freshSession, send, make, board, look };
  }

  const join = (boardId: string, userId: string, role: Role) =>
    db.prepare('INSERT INTO board_members VALUES (?, ?, ?)').run(boardId, userId, role);
  return { app, db, clock, routes, person, join };
}

export type Person = ReturnType<ReturnType<typeof setUp>['person']>;
