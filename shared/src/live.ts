import type { Card, Comment, Label, Person, Presence, Role } from './api.ts';

// GET /api/live, a WebSocket. The browser says who it is, then which board is on screen; the server tells
// what others change there. Everything is still saved through the API.

/** From the browser. The token comes first, and again whenever there is a new one. */
export type ToServer = { token: string } | { board: string | null };

/** One thing on a board as it is now, not what was done to it: getting it twice changes nothing. */
export type BoardNews =
  | { kind: 'head'; title: string; members: Person[]; labels: Label[]; role: Role }
  /** All of them, in order. One that isn't there was deleted, with its cards. */
  | { kind: 'lists'; lists: { id: string; title: string }[] }
  | {
      kind: 'card';
      card: Card;
      listId: string;
      /** The card before it, or null when it is first. */
      after: string | null;
      /** Its description or checklist changed: GET /api/cards/:id has them. */
      details?: true;
      /** A comment that was added or changed, or the id of one that was deleted. */
      comment?: Comment;
      commentGone?: string;
    }
  | { kind: 'cardGone'; id: string }
  /** Someone on the board came, went or chose another status. */
  | { kind: 'person'; id: string; presence: Presence };

export type ToBrowser =
  /** From here on every change on this board is told. `seq` is the same as in a GET of it that is up to date. */
  | { kind: 'ready'; board: string; seq: number }
  /** Deleted, or this person isn't on it. */
  | { kind: 'gone'; board: string }
  | { kind: 'news'; board: string; seq: number; news: BoardNews }
  /** This person's notifications, invites or boards changed. */
  | { kind: 'you' }
  /** Once it is let in, then every 25 seconds: a browser that hears nothing for longer has lost the connection. */
  | { kind: 'here' };

/** On the answer to a change: the `seq` its news has. */
export const SEQ_HEADER = 'x-board-seq';

/** Why the server closed it. */
export const CLOSED = { signedOut: 4401, tooMany: 4429 } as const;
export const HERE_MS = 25_000;
