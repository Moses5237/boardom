import { useEffect, useSyncExternalStore } from 'react';
import { call, currentSession, watchSession } from './api.ts';
import { BoardStore } from './board-store.ts';
import { link } from './live-link.ts';
import { cardOf, draftsOn, dropAllDrafts, keepDraft, warnAbout } from './drafts.ts';

// The boards that are open or still have something to save.

const stores = new Map<string, BoardStore>();

let lastUser: string | undefined;

/** Being logged out keeps what is waiting: the same person may come back, and an unreachable server looks
 *  the same. Someone else logging in ends it, so what one person did is never sent as another. */
watchSession(() => {
  const now = currentSession()?.user.id;
  const back = lastUser === undefined;
  lastUser = now;
  if (now === undefined) return;
  for (const [id, store] of stores) {
    if (store.userId !== now) {
      store.close();
      stores.delete(id);
    } else if (back && store.state.unsaved > 0) {
      void store.retry();
    }
  }
});

window.addEventListener('beforeunload', (e) => {
  if ([...stores.values()].some((store) => store.state.unsaved > 0)) e.preventDefault();
});

/** Whether every change on every board is saved, after trying. */
export async function finishChanges(): Promise<boolean> {
  const all = await Promise.all([...stores.values()].map((store) => store.finish()));
  return all.every(Boolean);
}

/** When the account goes. */
export function forgetEverything(): void {
  for (const id of [...stores.keys()]) forgetBoard(id);
  dropAllDrafts();
}

export function forgetBoard(id: string): void {
  stores.get(id)?.close();
  stores.delete(id);
}

function storeOf(id: string, userId: string): BoardStore {
  let store = stores.get(id);
  if (!store) {
    const made: BoardStore = new BoardStore(
      id,
      userId,
      (method, path, body) =>
        call(method, path, body, userId, (seq) => {
          made.answeredWith(seq);
        }),
      (board) => {
        warnAbout(id, true);
        // What was typed for a card that is gone can't be reached any more. When the whole board is gone,
        // its page still shows it, and so does the window of a card that was open.
        const cards = new Set(board.lists.flatMap((l) => l.cards.map((c) => c.id)));
        for (const key of draftsOn(userId, id)) {
          if (!cards.has(cardOf(key)) && cardOf(key) !== made.onScreen) keepDraft(userId, id, key, null);
        }
      },
    );
    store = made;
    stores.set(id, store);
  }
  return store;
}

/** How often it looks for changes by others when they can't arrive by themselves. */
const EVERY_MS = 60_000;

export function useBoard(id: string, userId: string): BoardStore {
  const store = storeOf(id, userId);
  useSyncExternalStore(store.watch, () => store.state);
  useEffect(() => {
    void store.retry();
    const unfollow = link.follow(id, store);
    const timer = setInterval(() => {
      if (!link.live && document.visibilityState === 'visible') store.poll();
    }, EVERY_MS);
    return () => {
      unfollow();
      store.lost();
      clearInterval(timer);
    };
  }, [store, id]);
  return store;
}
