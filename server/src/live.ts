import type { WebSocket } from '@fastify/websocket';
import type { FastifyReply } from 'fastify';
import type { Comment, Role } from '../../shared/src/api.ts';
import { CLOSED, HERE_MS, SEQ_HEADER } from '../../shared/src/live.ts';
import type { BoardNews, ToBrowser } from '../../shared/src/live.ts';
import { roleOn } from './boards.ts';
import type { Db } from './db.ts';
import { readAccess } from './sessions.ts';
import { readHead, readLists, readPlacedCard } from './views.ts';

/** What changed on a board. The news about it is read from the database. */
export type Changed =
  'head' | 'lists' | { card: string; details?: true; comment?: Comment; commentGone?: string } | { cardGone: string };

/** How long a new connection has to say who it is. */
const SIGN_IN_MS = 5000;
/** Connections of one home or office that haven't said who they are yet. */
const MAX_WAITING = 20;
/** Of everyone together: they must not take the places of those who are logged in. */
const MAX_ALL_WAITING = 500;
/** Tabs and devices of one person. */
const MAX_PER_PERSON = 20;
const MAX_ALL = 2000;
/** From one browser between two heartbeats. It sends one for each board opened and each new token. */
const MAX_MESSAGES = 100;
/** What may wait for a browser that reads too slowly. Cut off, it connects again and reads the board. */
const MAX_BUFFERED = 256 * 1024;
/** How long closing one waits for the browser's answer: until then it still takes up memory. */
export const CLOSE_MS = 1000;
/** The largest message a browser may send. */
export const MAX_MESSAGE = 4096;

interface Client {
  socket: WebSocket;
  network: string;
  /** Null until it has said who it is. */
  who: { userId: string; token: string } | null;
  board: string | null;
  /** Answered the last heartbeat. */
  answered: boolean;
  messages: number;
}

interface Options {
  db: Db;
  secret: Buffer;
  now: () => number;
  log: { error: (what: object, message: string) => void };
}

export type Live = ReturnType<typeof liveOn>;

/** The open connections. There is one server process, so all of them are here. */
export function liveOn({ db, secret, now, log }: Options) {
  const clients = new Set<Client>();
  /** Counts changes on all boards. It starts at the time, so after a restart it goes on higher. */
  let last = now();
  const started = last;
  /** Of the last change on each board since the start. */
  const seqs = new Map<string, number>();
  const seqOf = (boardId: string) => seqs.get(boardId) ?? started;

  function send({ socket }: Client, message: ToBrowser): void {
    if (socket.bufferedAmount > MAX_BUFFERED) socket.terminate();
    else socket.send(JSON.stringify(message));
  }

  /** Asked again for each message: the session may have ended, or its token run out. */
  function isSignedIn({ who }: Client): boolean {
    return who !== null && readAccess(db, secret, who.token, now())?.user.id === who.userId;
  }

  function drop(client: Client, code: number): void {
    clients.delete(client);
    client.socket.close(code);
  }

  /** What this person may do on the board they are looking at. Tells them when it is nothing any more. */
  function roleOf(client: Client, boardId: string): Role | null {
    if (!client.who || !isSignedIn(client)) {
      drop(client, CLOSED.signedOut);
      return null;
    }
    const role = roleOn(db, boardId, client.who.userId);
    if (role) return role;
    client.board = null;
    send(client, { kind: 'gone', board: boardId });
    return null;
  }

  function read(boardId: string, changed: Changed): BoardNews | null {
    // The role is each reader's own.
    if (changed === 'head') return { kind: 'head', ...readHead(db, boardId), role: 'viewer' };
    if (changed === 'lists') return { kind: 'lists', lists: readLists(db, boardId) };
    if ('cardGone' in changed) return { kind: 'cardGone', id: changed.cardGone };
    const { card: id, ...more } = changed;
    const placed = readPlacedCard(db, id);
    return placed && { kind: 'card', ...placed, ...more };
  }

  /** Tells everyone who has the board open. Call it once the change is committed, before anything else runs. */
  function tell(reply: FastifyReply, boardId: string, changed: Changed): void {
    const seq = ++last;
    seqs.set(boardId, seq);
    reply.header(SEQ_HEADER, seq);
    const watching = [...clients].filter((c) => c.board === boardId);
    try {
      const readers = watching.flatMap((client) => {
        const role = roleOf(client, boardId);
        return role ? [{ client, role }] : [];
      });
      if (!readers.length) return;
      const news = read(boardId, changed);
      if (!news) return;
      for (const { client, role } of readers) {
        send(client, { kind: 'news', board: boardId, seq, news: news.kind === 'head' ? { ...news, role } : news });
      }
    } catch (err) {
      // The change itself is saved. Cut off, the browsers connect again and read the board.
      log.error({ err }, 'live: a change was not told');
      for (const { socket } of watching) socket.terminate();
    }
  }

  /** For a change that was saved before, when its answer was lost: the board as it is now has it. */
  function already(reply: FastifyReply, boardId: string): void {
    reply.header(SEQ_HEADER, seqOf(boardId));
  }

  /** Tells these people that there is something new for them, whatever page they are on. */
  function tellPeople(ids: string[]): void {
    for (const client of clients) if (client.who && ids.includes(client.who.userId)) send(client, { kind: 'you' });
  }

  /** Closes the connections of sessions that have ended. */
  function sweep(): void {
    for (const client of clients) if (client.who && !isSignedIn(client)) drop(client, CLOSED.signedOut);
  }

  const heartbeat = setInterval(() => {
    try {
      sweep();
      for (const client of clients) {
        if (!client.answered) {
          client.socket.terminate();
          continue;
        }
        client.answered = false;
        client.messages = 0;
        client.socket.ping();
        if (client.who) send(client, { kind: 'here' });
      }
    } catch (err) {
      log.error({ err }, 'live: the heartbeat failed');
    }
  }, HERE_MS);
  heartbeat.unref();

  function signIn(client: Client, token: string): void {
    const userId = readAccess(db, secret, token, now())?.user.id;
    // Nor does a connection pass from one person to another.
    if (!userId || (client.who && client.who.userId !== userId)) {
      drop(client, CLOSED.signedOut);
      return;
    }
    const others = [...clients].filter((c) => c !== client && c.who?.userId === userId);
    if (others.length >= MAX_PER_PERSON) {
      drop(client, CLOSED.tooMany);
      return;
    }
    const isNew = !client.who;
    client.who = { userId, token };
    // Now it knows that it is let in.
    if (isNew) send(client, { kind: 'here' });
  }

  function hear(client: Client, text: string): void {
    let message: unknown;
    try {
      message = JSON.parse(text);
    } catch {
      message = null;
    }
    const { token, board } = (message ?? {}) as { token?: unknown; board?: unknown };
    if (++client.messages > MAX_MESSAGES) drop(client, CLOSED.tooMany);
    else if (typeof token === 'string') signIn(client, token);
    else if (!client.who) drop(client, CLOSED.signedOut);
    else if (typeof board === 'string') {
      client.board = board;
      if (roleOf(client, board)) send(client, { kind: 'ready', board, seq: seqOf(board) });
    } else if (board === null) client.board = null;
    // Anything else is from a newer web app.
  }

  function connect(socket: WebSocket, network: string): void {
    const client: Client = { socket, network, who: null, board: null, answered: true, messages: 0 };
    const waiting = [...clients].filter((c) => !c.who);
    const near = waiting.filter((c) => c.network === network);
    if (clients.size >= MAX_ALL || waiting.length >= MAX_ALL_WAITING || near.length >= MAX_WAITING) {
      drop(client, CLOSED.tooMany);
      return;
    }
    clients.add(client);
    const timer = setTimeout(() => {
      if (!client.who) drop(client, CLOSED.signedOut);
    }, SIGN_IN_MS);
    socket.on('pong', () => (client.answered = true));
    socket.on('close', () => {
      clearTimeout(timer);
      clients.delete(client);
    });
    socket.on('message', (data: Buffer) => {
      // What was still on its way when it was dropped.
      if (!clients.has(client)) return;
      try {
        hear(client, data.toString('utf8'));
      } catch (err) {
        log.error({ err }, 'live: a message was not handled');
        socket.terminate();
      }
    });
  }

  /** For stopping the server: the browsers come back by themselves. */
  function close(sockets: Iterable<WebSocket>): void {
    clearInterval(heartbeat);
    for (const socket of sockets) socket.close(1001);
  }

  return { connect, tell, already, tellPeople, sweep, seqOf, close };
}
