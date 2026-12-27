import { useState } from 'react';
import type { Card, Place, Status } from '../../shared/src/api.ts';
import { CallError } from './api.ts';
import {
  addCard,
  addList,
  changeCard,
  findCard,
  forgetBoard,
  moveCard,
  moveList,
  placeAt,
  removeCard,
  removeList,
  renameList,
} from './board-state.ts';
import type { BoardStore } from './board-state.ts';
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

/** What people do on a board. `focus` names what takes the focus when the change is drawn. */
function actionsOn(store: BoardStore, boardId: string, tell: (news: News) => void, focus: (key: string) => void) {
  const sendMove = (card: Card, listId: string, place: Place) =>
    store.change({
      label: strings.movingOf(card.title),
      apply: (b) => moveCard(b, card.id, listId, place),
      send: (request) => request('POST', `cards/${card.id}/move`, { listId, ...place }),
    });
  const sendCard = (card: Card, label: string, what: Partial<Card>) =>
    store.change({
      label,
      apply: (b) => changeCard(b, card.id, what),
      send: (request) => request('PATCH', `cards/${card.id}`, what),
    });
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
      const card: Card = { id: crypto.randomUUID(), title, status: 'waiting' };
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
        text: strings.moved(card.title, to.title, index + 1, of),
        undo: undoing(cardId, () => sendMove(card, list.id, back)),
      });
    },
    deleteCard: (card: Card) => {
      const at = store.state.board && findCard(store.state.board, card.id);
      const near = at && (at.list.cards[at.index + 1] ?? at.list.cards[at.index - 1]);
      if (at) focus(near ? `card:${near.id}` : `add:${at.list.id}`);
      void store.change({
        label: strings.deletingOf(card.title),
        apply: (b) => removeCard(b, card.id),
        send: (request) => evenIfGone(request('DELETE', `cards/${card.id}`)),
      });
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
      void store.change({
        label: strings.deletingOf(title),
        apply: (b) => removeList(b, id),
        send: (request) => evenIfGone(request('DELETE', `lists/${id}`)),
      });
    },

    renameBoard: (title: string) => {
      void store.change({
        label: strings.renamingTo(title),
        apply: (b) => ({ ...b, title }),
        send: (request) => request('PATCH', `boards/${boardId}`, { title }),
      });
    },
    deleteBoard: (title: string) => {
      void store
        .change({
          label: strings.deletingOf(title),
          apply: (b) => b,
          send: (request) => evenIfGone(request('DELETE', `boards/${boardId}`)),
        })
        .then((ok) => {
          if (!ok) return;
          forgetBoard(boardId);
          // By then the person may be on another page.
          if (window.location.pathname === `/b/${boardId}`) go('/', 'replace');
        });
    },
  };
}

export type Actions = ReturnType<typeof actionsOn>;

export function useActions(...args: Parameters<typeof actionsOn>): Actions {
  const [actions] = useState(() => actionsOn(...args));
  return actions;
}
