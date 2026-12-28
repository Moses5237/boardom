import { useState } from 'react';
import type { ChecklistItem, ItemChange, Label, Named, Place, Status } from '../../shared/src/api.ts';
import { CallError } from './call-error.ts';
import {
  addCard,
  addItem,
  addList,
  changeCard,
  changeChecklist,
  findCard,
  moveCard,
  moveItem,
  moveList,
  placeAt,
  putLabel,
  removeCard,
  removeLabel,
  removeList,
  renameList,
  setAssignee,
  setLabel,
} from './board-changes.ts';
import { forgetBoard } from './board-state.ts';
import type { Card } from './board-changes.ts';
import type { BoardStore } from './board-store.ts';
import { dropCardDrafts } from './drafts.ts';
import { go } from './navigation.ts';
import { strings } from './strings.ts';

/** The last thing done, with a way back. */
export interface News {
  text: string;
  undo?: { cardId: string; run: () => void };
}

/** What has gone already needs no deleting: the answer to an earlier try may have been lost. */
const evenIfGone = (sent: Promise<unknown>) =>
  sent.catch((err: unknown) => {
    if (!(err instanceof CallError) || err.code !== 'not_found') throw err;
  });

/** The page that shows the board. */
interface Shown {
  tell: (news: News) => void;
  /** Names what takes the focus when the change is drawn. */
  focus: (key: string) => void;
  /** Told of a card that is made or changed here. */
  touch: (cardId: string) => void;
  /** Whether the filter lets it through. */
  isShown: (card: Card) => boolean;
}

/** What people do on a board. */
function actionsOn(store: BoardStore, boardId: string, { tell, focus, touch, isShown }: Shown) {
  const sendMove = (card: Card, listId: string, place: Place) =>
    store.change({
      label: strings.movingOf(card.title),
      apply: (b) => moveCard(b, card.id, listId, place),
      send: (request) => request('POST', `cards/${card.id}/move`, { listId, ...place }),
    });
  const sendCard = (card: Card, label: string, what: Partial<Card>) => {
    touch(card.id);
    return store.change({
      label,
      apply: (b) => changeCard(b, card.id, what),
      send: (request) => request('PATCH', `cards/${card.id}`, what),
    });
  };
  /** What was typed for cards that are gone goes too. */
  const dropDrafts = (cards: Card[]) => (saved: boolean) => {
    if (saved) for (const { id } of cards) dropCardDrafts(store.userId, boardId, id);
  };
  /** Tells what was done once it is saved; a refusal has its own message. */
  const tellWhen = (saved: Promise<boolean>, news: News) => {
    void saved.then((ok) => {
      if (ok) tell(news);
    });
  };
  const undoing = (cardId: string, again: () => Promise<boolean>) => ({
    cardId,
    run: () => {
      focus(`card:${cardId}`);
      tellWhen(again(), { text: strings.undone });
    },
  });

  return {
    addCard: (listId: string, title: string) => {
      const card: Card = {
        id: crypto.randomUUID(),
        title,
        status: 'waiting',
        due: null,
        labels: [],
        assignees: [],
        comments: 0,
        itemsDone: 0,
        items: 0,
        details: { description: '', revision: 0, checklist: [] },
      };
      touch(card.id);
      return store.change({
        label: strings.addingOf(title),
        apply: (b) => addCard(b, listId, card),
        send: (request) => request('POST', `lists/${listId}/cards`, { id: card.id, title }),
      });
    },
    setStatus: (card: Card, status: Status) => {
      const label = strings.statusOf(card.title);
      tellWhen(sendCard(card, label, { status }), {
        text: strings.statusSet(card.title, strings.status[status]),
        undo: undoing(card.id, () => sendCard(card, label, { status: card.status })),
      });
    },
    renameCard: (card: Card, title: string) => {
      void sendCard(card, strings.renamingTo(title), { title });
    },
    setDue: (card: Card, due: string | null) => {
      void sendCard(card, strings.dueOf(card.title), { due });
    },
    setAssignee: (card: Card, { id, name }: Named, on: boolean) => {
      touch(card.id);
      void store.change({
        label: strings.assigneeOn(name, card.title),
        apply: (b) => setAssignee(b, card.id, id, on),
        send: (request) => {
          const path = `cards/${card.id}/assignees/${id}`;
          return on ? request('PUT', path) : evenIfGone(request('DELETE', path));
        },
      });
    },
    setLabel: (card: Card, label: Label, on: boolean) => {
      touch(card.id);
      void store.change({
        label: strings.labelOn(label.name, card.title),
        apply: (b) => setLabel(b, card.id, label.id, on),
        send: (request) => {
          const path = `cards/${card.id}/labels/${label.id}`;
          return on ? request('PUT', path) : evenIfGone(request('DELETE', path));
        },
      });
    },

    addItem: (cardId: string, title: string) => {
      const item: ChecklistItem = { id: crypto.randomUUID(), title, done: false };
      return store.change({
        label: strings.addingOf(title),
        apply: (b) => changeChecklist(b, cardId, (items) => addItem(items, item)),
        send: (request) => request('POST', `cards/${cardId}/items`, { id: item.id, title }),
      });
    },
    changeItem: (cardId: string, item: ChecklistItem, what: ItemChange) => {
      void store.change({
        label: strings.changingOf(item.title),
        apply: (b) =>
          changeChecklist(b, cardId, (items) => items.map((i) => (i.id === item.id ? { ...i, ...what } : i))),
        send: (request) => request('PATCH', `items/${item.id}`, what),
      });
    },
    moveItem: (cardId: string, item: ChecklistItem, items: ChecklistItem[], index: number) => {
      const place = placeAt(items, item.id, index);
      focus(`item:${item.id}`);
      void store.change({
        label: strings.movingOf(item.title),
        apply: (b) => changeChecklist(b, cardId, (now) => moveItem(now, item.id, place)),
        send: (request) => request('POST', `items/${item.id}/move`, place),
      });
    },
    deleteItem: (cardId: string, item: ChecklistItem, items: ChecklistItem[]) => {
      const at = items.findIndex((i) => i.id === item.id);
      const near = items[at + 1] ?? items[at - 1];
      focus(near ? `item:${near.id}` : 'add:item');
      void store.change({
        label: strings.deletingOf(item.title),
        apply: (b) => changeChecklist(b, cardId, (now) => now.filter((i) => i.id !== item.id)),
        send: (request) => evenIfGone(request('DELETE', `items/${item.id}`)),
      });
    },

    addLabel: (label: Label) =>
      store.change({
        label: strings.addingOf(label.name),
        apply: (b) => putLabel(b, label),
        send: (request) => request('POST', `boards/${boardId}/labels`, label),
      }),
    changeLabel: ({ id, name, colour }: Label) => {
      void store.change({
        label: strings.changingOf(name),
        // Not when it is gone: this would bring it back.
        apply: (b) => (b.labels.some((l) => l.id === id) ? putLabel(b, { id, name, colour }) : b),
        send: (request) => request('PATCH', `labels/${id}`, { name, colour }),
      });
    },
    deleteLabel: ({ id, name }: Label) => {
      focus('add:label');
      void store.change({
        label: strings.deletingOf(name),
        apply: (b) => removeLabel(b, id),
        send: (request) => evenIfGone(request('DELETE', `labels/${id}`)),
      });
    },

    moveCard: (cardId: string, listId: string, index: number) => {
      const { board } = store.state;
      const from = board && findCard(board, cardId);
      const to = board?.lists.find((l) => l.id === listId);
      if (!from || !to || (from.list.id === listId && from.index === index)) return;
      const { card, list } = from;
      const back = placeAt(list.cards, cardId, from.index);
      const of = to.cards.filter((c) => c.id !== cardId).length + 1;
      focus(`card:${cardId}`);
      tellWhen(sendMove(card, listId, placeAt(to.cards, cardId, index)), {
        // Among hidden cards its place says nothing.
        text: to.cards.every(isShown)
          ? strings.moved(card.title, to.title, index + 1, of)
          : strings.movedTo(card.title, to.title),
        undo: undoing(cardId, () => sendMove(card, list.id, back)),
      });
    },
    deleteCard: (card: Card) => {
      const at = store.state.board && findCard(store.state.board, card.id);
      const near =
        at && (at.list.cards.slice(at.index + 1).find(isShown) ?? at.list.cards.slice(0, at.index).findLast(isShown));
      if (at) focus(near ? `card:${near.id}` : `add:${at.list.id}`);
      void store
        .change({
          label: strings.deletingOf(card.title),
          apply: (b) => removeCard(b, card.id),
          send: (request) => evenIfGone(request('DELETE', `cards/${card.id}`)),
        })
        .then(dropDrafts([card]));
    },

    addList: (title: string) => {
      const id = crypto.randomUUID();
      return store.change({
        label: strings.addingOf(title),
        apply: (b) => addList(b, { id, title, cards: [] }),
        send: (request) => request('POST', `boards/${boardId}/lists`, { id, title }),
      });
    },
    renameList: (id: string, title: string) => {
      void store.change({
        label: strings.renamingTo(title),
        apply: (b) => renameList(b, id, title),
        send: (request) => request('PATCH', `lists/${id}`, { title }),
      });
    },
    moveList: (id: string, title: string, index: number) => {
      const place = placeAt(store.state.board?.lists ?? [], id, index);
      focus(`list:${id}`);
      void store.change({
        label: strings.movingOf(title),
        apply: (b) => moveList(b, id, place),
        send: (request) => request('POST', `lists/${id}/move`, place),
      });
    },
    deleteList: (id: string, title: string) => {
      const lists = store.state.board?.lists ?? [];
      const at = lists.findIndex((l) => l.id === id);
      const near = lists[at + 1] ?? lists[at - 1];
      focus(near ? `list:${near.id}` : 'add:list');
      void store
        .change({
          label: strings.deletingOf(title),
          apply: (b) => removeList(b, id),
          send: (request) => evenIfGone(request('DELETE', `lists/${id}`)),
        })
        .then(dropDrafts(lists[at]?.cards ?? []));
    },

    renameBoard: (title: string) => {
      void store.change({
        label: strings.renamingTo(title),
        apply: (b) => ({ ...b, title }),
        send: (request) => request('PATCH', `boards/${boardId}`, { title }),
      });
    },
    deleteBoard: (title: string) => {
      const cards = (store.state.board?.lists ?? []).flatMap((l) => l.cards);
      void store
        .change({
          label: strings.deletingOf(title),
          apply: (b) => b,
          send: (request) => evenIfGone(request('DELETE', `boards/${boardId}`)),
        })
        .then((ok) => {
          if (!ok) return;
          dropDrafts(cards)(true);
          forgetBoard(boardId);
          // By then the person may be on another page.
          if (window.location.pathname.startsWith(`/b/${boardId}`)) go('/', 'replace');
        });
    },
  };
}

export type Actions = ReturnType<typeof actionsOn>;

export function useActions(...args: Parameters<typeof actionsOn>): Actions {
  const [actions] = useState(() => actionsOn(...args));
  return actions;
}
