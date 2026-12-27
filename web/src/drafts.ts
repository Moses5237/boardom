import { currentSession, watchSession } from './api.ts';

// Descriptions that were typed and not saved yet. They survive a reload, in this tab only.

export interface Draft {
  text: string;
  /** Of the description it was started from. */
  revision: number;
}

const PREFIX = 'boardom-draft:';
const keyOf = (userId: string, cardId: string) => `${PREFIX}${userId}:${cardId}`;

const keys = () => Object.keys(sessionStorage).filter((key) => key.startsWith(PREFIX));

export function readDraft(userId: string, cardId: string): Draft | null {
  try {
    const found = JSON.parse(sessionStorage.getItem(keyOf(userId, cardId)) ?? 'null') as Partial<Draft> | null;
    return typeof found?.text === 'string' && typeof found.revision === 'number'
      ? { text: found.text, revision: found.revision }
      : null;
  } catch {
    return null;
  }
}

export function keepDraft(userId: string, cardId: string, draft: Draft | null): void {
  try {
    if (draft) sessionStorage.setItem(keyOf(userId, cardId), JSON.stringify(draft));
    else sessionStorage.removeItem(keyOf(userId, cardId));
  } catch {
    // No room, or storage is switched off: the text is still in the box.
  }
}

/** Another person on this tab doesn't get them. */
watchSession(() => {
  const now = currentSession()?.user.id;
  if (now === undefined) return;
  for (const key of keys()) if (!key.startsWith(keyOf(now, ''))) sessionStorage.removeItem(key);
});

// They end with the tab.
window.addEventListener('beforeunload', (e) => {
  if (keys().length > 0) e.preventDefault();
});
