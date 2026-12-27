import { useCallback, useEffect, useRef, useState } from 'react';
import type { Board, Card, List, Place } from '../../shared/src/api.ts';
import { call, CallError } from './api.ts';
import { strings } from './strings.ts';

// What a change does to the board on screen. Each gives back a new board, and the same one when the
// thing it is about has gone.

export function findCard(board: Board, id: string): { list: List; card: Card; index: number } | null {
  for (const list of board.lists) {
    const index = list.cards.findIndex((c) => c.id === id);
    const card = list.cards[index];
    if (card) return { list, card, index };
  }
  return null;
}

const mapLists = (board: Board, change: (list: List) => List): Board => ({ ...board, lists: board.lists.map(change) });

export const addList = (board: Board, list: List): Board => ({ ...board, lists: [...board.lists, list] });

export const renameList = (board: Board, id: string, title: string): Board =>
  mapLists(board, (l) => (l.id === id ? { ...l, title } : l));

export const removeList = (board: Board, id: string): Board => ({
  ...board,
  lists: board.lists.filter((l) => l.id !== id),
});

export const addCard = (board: Board, listId: string, card: Card): Board =>
  mapLists(board, (l) => (l.id === listId ? { ...l, cards: [...l.cards, card] } : l));

export const changeCard = (board: Board, id: string, change: Partial<Card>): Board =>
  mapLists(board, (l) => ({ ...l, cards: l.cards.map((c) => (c.id === id ? { ...c, ...change } : c)) }));

export const removeCard = (board: Board, id: string): Board =>
  mapLists(board, (l) => ({ ...l, cards: l.cards.filter((c) => c.id !== id) }));

const insert = <T>(items: T[], item: T, index: number): T[] => [...items.slice(0, index), item, ...items.slice(index)];

/** `index` counts among the others: the place it has afterwards. */
export function moveCard(board: Board, id: string, listId: string, index: number): Board {
  const found = findCard(board, id);
  if (!found || !board.lists.some((l) => l.id === listId)) return board;
  return mapLists(removeCard(board, id), (l) =>
    l.id === listId ? { ...l, cards: insert(l.cards, found.card, index) } : l,
  );
}

export function moveList(board: Board, id: string, index: number): Board {
  const list = board.lists.find((l) => l.id === id);
  return list ? { ...board, lists: insert(removeList(board, id).lists, list, index) } : board;
}

/** The neighbours of something, which is how the server is told where it went. */
export function placeOf(items: { id: string }[], id: string): Place {
  const at = items.findIndex((item) => item.id === id);
  return { prev: items[at - 1]?.id ?? null, next: items[at + 1]?.id ?? null };
}

export type Change = (apply: (board: Board) => Board, send: (board: Board) => Promise<unknown>) => Promise<boolean>;

/**
 * A board, and a way to change it. A change shows at once and is sent in the background, one at a time
 * and in order. When one is refused, the message says why and the board is fetched again.
 */
export function useBoard(id: string) {
  const [board, setBoard] = useState<Board | null>(null);
  const [problem, setProblem] = useState<CallError | null>(null);
  const latest = useRef<Board | null>(null);
  const queue = useRef(Promise.resolve());
  const waiting = useRef(0);
  const stale = useRef(false);

  const show = useCallback((next: Board) => {
    latest.current = next;
    setBoard(next);
  }, []);

  const load = useCallback(async () => {
    try {
      const fresh = await call<Board>('GET', `boards/${id}`);
      // A change made meanwhile isn't in this answer; the board is fetched again after it.
      if (waiting.current > 0) return;
      stale.current = false;
      show(fresh);
    } catch (err) {
      setProblem(asCallError(err));
    }
  }, [id, show]);

  useEffect(() => {
    void load();
  }, [load]);

  const change: Change = useCallback(
    (apply, send) => {
      if (!latest.current) return Promise.resolve(false);
      const next = apply(latest.current);
      show(next);
      setProblem(null);
      waiting.current++;
      const result = queue.current.then(async () => {
        try {
          await send(next);
          return true;
        } catch (err) {
          stale.current = true;
          setProblem(asCallError(err));
          return false;
        } finally {
          waiting.current--;
          if (stale.current && waiting.current === 0) await load();
        }
      });
      queue.current = result.then(() => undefined);
      return result;
    },
    [load, show],
  );

  const retry = useCallback(() => {
    setProblem(null);
    void load();
  }, [load]);

  return { board, problem, change, retry };
}

const asCallError = (err: unknown) =>
  err instanceof CallError ? err : new CallError('unexpected', strings.unexpected);
