import { useState } from 'react';
import type { Board, Card, Status } from '../../shared/src/api.ts';
import { call } from './api.ts';
import { addCard, changeCard, findCard, moveCard, placeOf, removeCard } from './board-state.ts';
import type { Change } from './board-state.ts';
import { strings } from './strings.ts';

/** The last thing done, shown for a while with a way back. */
export interface News {
  text: string;
  undo?: () => void;
}

/** What people do on a board. */
export interface Actions {
  add: (listId: string, id: string, title: string) => Promise<boolean>;
  setStatus: (card: Card, status: Status) => void;
  rename: (card: Card, title: string) => void;
  move: (cardId: string, listId: string, index: number) => void;
  remove: (card: Card) => void;
}

export function useActions(change: Change, latest: { current: Board | null }, tell: (news: News) => void): Actions {
  const [actions] = useState((): Actions => {
    const sendMove = (cardId: string, listId: string, index: number) =>
      change(
        (b) => moveCard(b, cardId, listId, index),
        (b) => {
          const cards = b.lists.find((l) => l.id === listId)?.cards ?? [];
          return call('POST', `cards/${cardId}/move`, { listId, ...placeOf(cards, cardId) });
        },
      );
    const sendCard = (id: string, what: Partial<Card>) =>
      change(
        (b) => changeCard(b, id, what),
        () => call('PATCH', `cards/${id}`, what),
      );
    /** Tells what was done once it is saved; a refusal has its own message. */
    const tellWhen = (saved: Promise<boolean>, news: News) => {
      void saved.then((ok) => {
        if (ok) tell(news);
      });
    };
    return {
      add: (listId, id, title) => {
        const card: Card = { id, title, status: 'waiting' };
        return change(
          // It is there already when only the answer to an earlier try was lost.
          (b) => (findCard(b, id) ? b : addCard(b, listId, card)),
          () => call('POST', `lists/${listId}/cards`, { id, title }),
        );
      },
      setStatus: (card, status) => {
        const undo = () => {
          tellWhen(sendCard(card.id, { status: card.status }), { text: strings.undone });
        };
        tellWhen(sendCard(card.id, { status }), {
          text: strings.statusSet(card.title, strings.status[status]),
          undo,
        });
      },
      rename: (card, title) => void sendCard(card.id, { title }),
      move: (cardId, listId, index) => {
        const from = latest.current && findCard(latest.current, cardId);
        const to = latest.current?.lists.find((l) => l.id === listId);
        if (!from || !to || (from.list.id === listId && from.index === index)) return;
        const of = to.cards.filter((c) => c.id !== cardId).length + 1;
        const undo = () => {
          tellWhen(sendMove(cardId, from.list.id, from.index), { text: strings.undone });
        };
        const text = strings.moved(from.card.title, to.title, index + 1, of);
        tellWhen(sendMove(cardId, listId, index), { text, undo });
      },
      remove: (card) =>
        void change(
          (b) => removeCard(b, card.id),
          () => call('DELETE', `cards/${card.id}`),
        ),
    };
  });
  return actions;
}
