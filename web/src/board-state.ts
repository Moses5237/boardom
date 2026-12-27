import { useEffect, useSyncExternalStore } from 'react';
import type * as api from '../../shared/src/api.ts';
import type { CardDetails, ChecklistItem, Description, Label, Place } from '../../shared/src/api.ts';
import { call, CallError, currentSession, watchSession } from './api.ts';
import type { Method } from './api.ts';
import { keepDraft } from './drafts.ts';
import { strings } from './strings.ts';

/** A card, with its details once it has been opened. */
export type Card = api.Card & { details?: CardDetails };
export type List = Omit<api.List, 'cards'> & { cards: Card[] };
export type Board = Omit<api.Board, 'lists'> & { lists: List[] };

// What a change does to a board. Each gives back a new board, and leaves alone what has gone. Doing one
// twice is the same as once: a change is done again on top of a board that may have it already.

export function findCard(board: Board, id: string): { list: List; card: Card; index: number } | null {
  for (const list of board.lists) {
    const index = list.cards.findIndex((c) => c.id === id);
    const card = list.cards[index];
    if (card) return { list, card, index };
  }
  return null;
}

const mapLists = (board: Board, change: (list: List) => List): Board => ({ ...board, lists: board.lists.map(change) });

export const addList = (board: Board, list: List): Board =>
  board.lists.some((l) => l.id === list.id) ? board : { ...board, lists: [...board.lists, list] };

export const renameList = (board: Board, id: string, title: string): Board =>
  mapLists(board, (l) => (l.id === id ? { ...l, title } : l));

export const removeList = (board: Board, id: string): Board => ({
  ...board,
  lists: board.lists.filter((l) => l.id !== id),
});

export const addCard = (board: Board, listId: string, card: Card): Board =>
  findCard(board, card.id)
    ? board
    : mapLists(board, (l) => (l.id === listId ? { ...l, cards: [...l.cards, card] } : l));

const mapCards = (board: Board, change: (card: Card) => Card): Board =>
  mapLists(board, (l) => ({ ...l, cards: l.cards.map(change) }));

export const changeCard = (board: Board, id: string, change: Partial<Card>): Board =>
  mapCards(board, (c) => (c.id === id ? { ...c, ...change } : c));

export const changeDescription = (board: Board, id: string, text: Description): Board =>
  mapCards(board, (c) => (c.id === id && c.details ? { ...c, details: { ...c.details, ...text } } : c));

/** Changes a card's checklist, and what the board says about it. */
export const changeChecklist = (board: Board, id: string, change: (items: ChecklistItem[]) => ChecklistItem[]) =>
  mapCards(board, (c) => {
    if (c.id !== id || !c.details) return c;
    const checklist = change(c.details.checklist);
    const itemsDone = checklist.filter((item) => item.done).length;
    return { ...c, details: { ...c.details, checklist }, items: checklist.length, itemsDone };
  });

export const addItem = (items: ChecklistItem[], item: ChecklistItem): ChecklistItem[] =>
  items.some((i) => i.id === item.id) ? items : [...items, item];

export function moveItem(items: ChecklistItem[], id: string, place: Place): ChecklistItem[] {
  const item = items.find((i) => i.id === id);
  const others = items.filter((i) => i.id !== id);
  return item ? insert(others, item, place) : items;
}

/** Puts a label on a card, or takes it off. */
export const setLabel = (board: Board, id: string, labelId: string, on: boolean): Board =>
  mapCards(board, (c) => {
    if (c.id !== id) return c;
    const others = c.labels.filter((l) => l !== labelId);
    return { ...c, labels: on ? [...others, labelId] : others };
  });

/** Adds a label to the board, or changes it. */
export const putLabel = (board: Board, label: Label): Board => ({
  ...board,
  labels: board.labels.some((l) => l.id === label.id)
    ? board.labels.map((l) => (l.id === label.id ? label : l))
    : [...board.labels, label],
});

export const removeLabel = (board: Board, id: string): Board => ({
  ...mapCards(board, (c) => ({ ...c, labels: c.labels.filter((l) => l !== id) })),
  labels: board.labels.filter((l) => l.id !== id),
});

export const removeCard = (board: Board, id: string): Board =>
  mapLists(board, (l) => ({ ...l, cards: l.cards.filter((c) => c.id !== id) }));

interface Item {
  id: string;
}

/** By the server's rule: after `prev`, else before `next`, else last. */
function insert<T extends Item>(others: T[], item: T, { prev, next }: Place): T[] {
  const [before, behind] = [others.findIndex((o) => o.id === prev), others.findIndex((o) => o.id === next)];
  const at = before >= 0 ? before + 1 : behind >= 0 ? behind : others.length;
  return [...others.slice(0, at), item, ...others.slice(at)];
}

export function moveCard(board: Board, id: string, listId: string, place: Place): Board {
  const found = findCard(board, id);
  if (!found || !board.lists.some((l) => l.id === listId)) return board;
  return mapLists(removeCard(board, id), (l) =>
    l.id === listId ? { ...l, cards: insert(l.cards, found.card, place) } : l,
  );
}

export function moveList(board: Board, id: string, place: Place): Board {
  const list = board.lists.find((l) => l.id === id);
  return list ? { ...board, lists: insert(removeList(board, id).lists, list, place) } : board;
}

/** The place at `index`, counted among the others. */
export function placeAt(items: Item[], id: string, index: number): Place {
  const others = items.filter((item) => item.id !== id);
  return { prev: others[index - 1]?.id ?? null, next: others[index]?.id ?? null };
}

type Request = (method: Method, path: string, body?: object) => Promise<unknown>;

interface Change {
  /** What it is, for when it is refused. */
  label: string;
  apply: (board: Board) => Board;
  send: (request: Request) => Promise<unknown>;
}

interface Waiting extends Change {
  settle: (saved: boolean) => void;
}

interface BoardState {
  /** The board as the person left it, with what is still to be saved. */
  board: Board | null;
  gone: boolean;
  /** Why loading or saving has stopped; `retry` goes on. */
  problem: string;
  /** Changes the server turned down, each with the reason. */
  refused: string[];
  unsaved: number;
}

/** Nothing is wrong with the change itself: it is kept, to be sent again. */
const PASSING = new Set(['signed_out', 'offline', 'busy', 'too_many_tries', 'unexpected']);

const asCallError = (err: unknown) =>
  err instanceof CallError ? err : new CallError('unexpected', strings.unexpected);

/**
 * One person's copy of one board. A change shows at once and is sent in the background, one at a time and
 * in order. It outlives the page, so going elsewhere in the app loses nothing.
 */
export class BoardStore {
  state: BoardState = { board: null, gone: false, problem: '', refused: [], unsaved: 0 };
  readonly userId: string;
  private readonly id: string;
  private readonly watchers = new Set<() => void>();
  /** What the server has. */
  private saved: Board | null = null;
  private waiting: Waiting[] = [];
  private running: Promise<void> | null = null;
  /** The card whose details are read with the board: the last one opened. */
  private opened: string | null = null;
  private loads = 0;
  private sent = 0;
  private closed = false;

  constructor(id: string, userId: string) {
    this.id = id;
    this.userId = userId;
  }

  readonly watch = (changed: () => void) => {
    this.watchers.add(changed);
    return () => {
      this.watchers.delete(changed);
    };
  };

  private show(what: Partial<BoardState> = {}): void {
    const board = this.saved && this.waiting.reduce((b, change) => change.apply(b), this.saved);
    this.state = { ...this.state, ...what, board, unsaved: this.waiting.length };
    for (const changed of this.watchers) changed();
  }

  private readonly request: Request = (method, path, body) => call(method, path, body, this.userId);

  /** Null for a card that isn't there (any more). */
  private async details(id: string): Promise<CardDetails | null> {
    try {
      return (await this.request('GET', `cards/${id}`)) as CardDetails;
    } catch (err) {
      if (err instanceof CallError && err.code === 'not_found') return null;
      throw err;
    }
  }

  openCard(id: string): void {
    this.opened = id;
    void this.load();
  }

  /** A description is saved by itself, not in the queue: it can meet a newer one. */
  async saveDescription(cardId: string, text: Description): Promise<Description> {
    const kept = (await this.request('PUT', `cards/${cardId}/description`, text)) as Description;
    this.sent++;
    if (this.saved) this.saved = changeDescription(this.saved, cardId, kept);
    this.show();
    return kept;
  }

  async load(): Promise<void> {
    const mine = ++this.loads;
    const { sent } = this;
    try {
      const [fresh, details] = await Promise.all([
        this.request('GET', `boards/${this.id}`) as Promise<Board>,
        this.opened && this.details(this.opened),
      ]);
      if (this.closed || mine !== this.loads) return;
      // This answer may be from before a change that has been saved since.
      if (sent !== this.sent) {
        await this.load();
        return;
      }
      this.saved = this.opened && details ? changeCard(fresh, this.opened, { details }) : fresh;
      this.show(this.waiting.length ? {} : { problem: '' });
      // Its card was deleted somewhere else, so nobody can get to it any more.
      if (this.opened && this.state.board && !findCard(this.state.board, this.opened)) {
        keepDraft(this.userId, this.opened, null);
      }
    } catch (err) {
      if (this.closed || mine !== this.loads) return;
      const { code, message } = asCallError(err);
      if (code !== 'not_found') {
        this.show({ problem: message });
        return;
      }
      this.saved = null;
      this.giveUp();
      this.show({ gone: true });
    }
  }

  /** True once it is saved, false if it was turned down. */
  change(change: Change): Promise<boolean> {
    return new Promise((settle) => {
      if (!this.saved || this.closed) {
        settle(false);
        return;
      }
      this.waiting.push({ ...change, settle });
      this.show();
      // While stopped by a problem, it waits with the others.
      if (!this.state.problem) void this.send();
    });
  }

  private send(): Promise<void> {
    this.running ??= this.sendAll().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async sendAll(): Promise<void> {
    let refused = false;
    for (let next = this.waiting[0]; next; next = this.waiting[0]) {
      let problem: CallError | null = null;
      try {
        await next.send(this.request);
      } catch (err) {
        problem = asCallError(err);
      }
      // Given up meanwhile: the board is gone, or someone else is logged in.
      if (this.closed || this.waiting[0] !== next) return;
      if (problem && PASSING.has(problem.code)) {
        this.show({ problem: problem.message });
        return;
      }
      this.waiting.shift();
      this.sent++;
      if (problem) refused = true;
      else if (this.saved) this.saved = next.apply(this.saved);
      this.show(
        problem ? { refused: [...this.state.refused, strings.notSaved(next.label, problem.message)] } : undefined,
      );
      next.settle(!problem);
    }
    if (refused) await this.load();
  }

  /** Sends what is waiting, then fetches the board. */
  async retry(): Promise<void> {
    if (await this.finish()) await this.load();
  }

  /** Whether everything is saved, after trying. */
  async finish(): Promise<boolean> {
    if (!this.waiting.length) return true;
    if (this.state.problem) this.show({ problem: '' });
    await this.send();
    return !this.waiting.length;
  }

  readonly forgetRefused = () => {
    this.show({ refused: [] });
  };

  private giveUp(): void {
    const dropped = this.waiting;
    this.waiting = [];
    for (const { settle } of dropped) settle(false);
  }

  close(): void {
    this.closed = true;
    this.giveUp();
  }
}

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

export function forgetBoard(id: string): void {
  stores.get(id)?.close();
  stores.delete(id);
}

function storeOf(id: string, userId: string): BoardStore {
  let store = stores.get(id);
  if (!store) {
    store = new BoardStore(id, userId);
    stores.set(id, store);
  }
  return store;
}

export function useBoard(id: string, userId: string): BoardStore {
  const store = storeOf(id, userId);
  useSyncExternalStore(store.watch, () => store.state);
  useEffect(() => {
    void store.retry();
  }, [store]);
  return store;
}
