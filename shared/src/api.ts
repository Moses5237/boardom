/** The one error shape. Clients branch on `error`; `message` is for people. */
export interface ApiError {
  error: string;
  message: string;
}

/** GET /api/health */
export interface Health {
  ok: true;
}

/** GET /api/site: what this server offers. */
export interface Site {
  signup: boolean;
}

export interface User {
  id: string;
  email: string;
  name: string;
}

/** A signed-in browser: the answer to log in, confirm, reset and refresh. The refresh token is only in a cookie. */
export interface Session {
  accessToken: string;
  /** Milliseconds since 1970. */
  expiresAt: number;
  user: User;
}

/** POST /api/auth/signup */
export interface SignupRequest {
  email: string;
  password: string;
  name: string;
}

/** POST /api/auth/reset/request */
export interface ResetRequest {
  email: string;
}

/** The answer to both, the same whether or not the address has an account. `id` goes back with the mailed code. */
export interface CodeSent {
  id: string;
}

/** POST /api/auth/confirm */
export interface ConfirmRequest {
  id: string;
  code: string;
}

/** POST /api/auth/reset/confirm */
export interface ResetConfirmRequest {
  id: string;
  code: string;
  password: string;
}

/** POST /api/auth/login */
export interface LoginRequest {
  email: string;
  password: string;
}

/** POST /api/account/password: ends every other session. */
export interface PasswordRequest {
  current: string;
  password: string;
}

/** POST /api/account/delete. 409 `sole_owner` when a board would be left to others without an owner. */
export interface DeleteAccountRequest {
  current: string;
}

// Boards. Whatever a person makes carries an id its browser chose, so sending it again makes nothing twice.

export type Role = 'owner' | 'editor' | 'viewer';
export type Status = 'waiting' | 'working' | 'done';

export interface BoardSummary {
  id: string;
  title: string;
  role: Role;
}

/** GET /api/boards */
export interface BoardList {
  boards: BoardSummary[];
}

export const COLOURS = ['red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'grey'] as const;
export type Colour = (typeof COLOURS)[number];

export interface Label {
  id: string;
  name: string;
  colour: Colour;
}

/** A card as a board shows it. */
export interface Card {
  id: string;
  title: string;
  status: Status;
  /** A calendar day, YYYY-MM-DD, without a time zone. */
  due: string | null;
  /** Ids of the board's labels. */
  labels: string[];
  /** How much of its checklist is done. */
  itemsDone: number;
  items: number;
}

export interface ChecklistItem {
  id: string;
  title: string;
  done: boolean;
}

/** PUT /api/cards/:id/description takes the text with the revision it was written on, and answers with both as
 *  they are kept. 409 `conflict` when there is a newer one. */
export interface Description {
  description: string;
  revision: number;
}

/** GET /api/cards/:id: what a board leaves out. */
export interface CardDetails extends Description {
  checklist: ChecklistItem[];
}

/** POST /api/boards/:id/labels; PATCH /api/labels/:id takes a name and a colour. */
export type LabelRequest = Label;

/** PATCH /api/items/:id: only what changes. New items (POST /api/cards/:id/items) take a CreateRequest. */
export interface ItemChange {
  title?: string;
  done?: boolean;
}

/** With its cards in order. */
export interface List {
  id: string;
  title: string;
  cards: Card[];
}

/** GET /api/boards/:id, with its lists in order. */
export interface Board extends BoardSummary {
  labels: Label[];
  lists: List[];
}

/** POST /api/boards, /api/boards/:id/lists (added last) and /api/lists/:id/cards (added last). */
export interface CreateRequest {
  id: string;
  title: string;
}

/** PATCH /api/boards/:id and /api/lists/:id */
export interface RenameRequest {
  title: string;
}

/** PATCH /api/cards/:id: only what changes. */
export interface CardChange {
  title?: string;
  status?: Status;
  due?: string | null;
}

/** Where something goes: after `prev`, or before `next`. The other one is used when the first is gone, and
 *  with neither it goes last. */
export interface Place {
  prev: string | null;
  next: string | null;
}

/** POST /api/cards/:id/move. The same for lists and checklist items takes only a Place. */
export interface CardMove extends Place {
  listId: string;
}

/** The answer to both: what it now comes after, or null when it is first. */
export interface Moved {
  after: string | null;
}
