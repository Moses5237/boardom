import { currentSession, watchSession } from './api.ts';

// Descriptions and comments that were typed and not saved yet. They survive a reload, in this tab only.
// A card's description goes by the card's id; its comments by `card/new` or `card/` and the comment's id.

export interface Draft {
  text: string;
  /** Of the description it was started from. Comments have none: 0. */
  revision: number;
  /** Of a new comment that was sent: sent again with the same id, it is stored once. */
  id?: string;
}

const PREFIX = 'boardom-draft:';
const keyOf = (userId: string, boardId: string, cardId: string) => `${PREFIX}${userId}:${boardId}:${cardId}`;

const keys = () => Object.keys(sessionStorage).filter((key) => key.startsWith(PREFIX));

/** What on a board has one. */
export function draftsOn(userId: string, boardId: string): string[] {
  const start = keyOf(userId, boardId, '');
  return keys()
    .filter((key) => key.startsWith(start))
    .map((key) => key.slice(start.length));
}

export function readDraft(userId: string, boardId: string, cardId: string): Draft | null {
  try {
    const found = JSON.parse(sessionStorage.getItem(keyOf(userId, boardId, cardId)) ?? 'null') as Partial<Draft> | null;
    return typeof found?.text === 'string' && typeof found.revision === 'number'
      ? { text: found.text, revision: found.revision, ...(typeof found.id === 'string' && { id: found.id }) }
      : null;
  } catch {
    return null;
  }
}

export function keepDraft(userId: string, boardId: string, cardId: string, draft: Draft | null): void {
  try {
    if (draft) sessionStorage.setItem(keyOf(userId, boardId, cardId), JSON.stringify(draft));
    else sessionStorage.removeItem(keyOf(userId, boardId, cardId));
  } catch {
    // No room, or storage is switched off: the text is still in the box.
  }
}

export const cardOf = (key: string) => key.split('/')[0] ?? key;

/** What of one card has one: its description, a new comment, a comment being changed. */
export const draftsOnCard = (userId: string, boardId: string, cardId: string) =>
  draftsOn(userId, boardId).filter((key) => cardOf(key) === cardId);

export function dropCardDrafts(userId: string, boardId: string, cardId: string): void {
  for (const key of draftsOnCard(userId, boardId, cardId)) keepDraft(userId, boardId, key, null);
}

export function dropDraftsOn(userId: string, boardId: string): void {
  for (const cardId of draftsOn(userId, boardId)) keepDraft(userId, boardId, cardId, null);
}

export function dropAllDrafts(): void {
  for (const key of keys()) sessionStorage.removeItem(key);
}

/** Another person on this tab doesn't get them. */
watchSession(() => {
  const now = currentSession()?.user.id;
  if (now === undefined) return;
  for (const key of keys()) if (!key.startsWith(`${PREFIX}${now}:`)) sessionStorage.removeItem(key);
});

/** Boards that are gone: their page showed the text, and it can't be saved any more. */
const shown = new Set<string>();

/** Whether closing the tab should ask, when there is unsaved text on this board. */
export function warnAbout(boardId: string, yes: boolean): void {
  if (yes) shown.delete(boardId);
  else shown.add(boardId);
}

// They end with the tab.
window.addEventListener('beforeunload', (e) => {
  if (keys().some((key) => !shown.has(key.split(':')[2] ?? ''))) e.preventDefault();
});
