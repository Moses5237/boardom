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

export const PRESENCES = ['online', 'away', 'busy'] as const;
export type Presence = (typeof PRESENCES)[number];

/** What people see of each other. */
export interface Profile {
  /** The id of their picture, for GET /api/pictures/:id. */
  picture: string | null;
  /** Their status. In a `User` it is what they chose; others see `away` while they don't have Boardom open. */
  presence: Presence;
}

export interface User extends Profile {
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

/** PUT /api/account/presence */
export interface PresenceRequest {
  presence: Presence;
}

/** PUT /api/account/picture takes a JPEG; DELETE takes it away. */
export interface PictureSaved {
  picture: string;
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
  /** Ids of the board's members. */
  assignees: string[];
  comments: number;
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
  /** Everyone on it, without addresses: who can be put on a card. */
  members: Person[];
  labels: Label[];
  lists: List[];
  /** Goes up with each change on it. See live.ts. */
  seq: number;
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

// Members. Only owners see addresses and invites.

export interface Member extends Profile {
  id: string;
  name: string;
  email?: string;
  role: Role;
}

export interface PendingInvite {
  id: string;
  email: string;
  role: Exclude<Role, 'owner'>;
}

/** GET /api/boards/:id/members */
export interface Members {
  members: Member[];
  invites: PendingInvite[];
}

/** PATCH /api/boards/:id/members/:userId. 409 `last_owner` when the board would have none; the same for
 *  DELETE, which is also how to leave. */
export interface RoleChange {
  role: Role;
}

/** POST /api/boards/:id/invites. 409 `already_member` or `already_invited`. An address without an account
 *  gets the same answer as one with. */
export type InviteRequest = PendingInvite;

/** GET /api/invites: those for the person asking. POST /api/invites/:id/accept answers with a BoardSummary. */
export interface InviteList {
  invites: { id: string; board: string; inviter: string; inviterEmail: string; role: PendingInvite['role'] }[];
}

// Cards have people on them: PUT and DELETE /api/cards/:id/assignees/:userId. 404 `member_gone` for someone
// who is not on the board.

export interface Named {
  id: string;
  name: string;
}

export type Person = Named & Profile;

export interface Comment {
  id: string;
  text: string;
  /** When it was written, in milliseconds. */
  at: number;
  edited: boolean;
  /** Null once the account is gone. */
  by: Named | null;
}

/** GET /api/cards/:id/comments, oldest first: the newest 50, or the 50 before the one of `?at=` (its time) and `?before=` (its id). */
export interface CommentList {
  comments: Comment[];
  /** Whether there are older ones. */
  more: boolean;
}

/** POST /api/cards/:id/comments. PATCH /api/comments/:id takes `text`, from its writer only; owners of the
 *  board may DELETE anyone's. */
export interface CommentRequest {
  id: string;
  text: string;
}

export type NoticeKind = 'joined' | 'declined' | 'role' | 'removed' | 'assigned' | 'comment';

/** GET /api/notifications, newest first. POST /api/notifications/read takes `upTo`, the time of the newest seen. */
export interface NoticeList {
  notices: {
    id: string;
    kind: NoticeKind;
    /** Whose doing it was; null once the account is gone. */
    by: string | null;
    boardId: string;
    cardId: string | null;
    /** The title of the card, or else of the board, as it was then. */
    about: string;
    at: number;
    read: boolean;
  }[];
}
