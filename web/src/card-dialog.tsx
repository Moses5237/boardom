import { useEffect, useId, useRef, useState } from 'react';
import type { Actions } from './board-actions.ts';
import type { Board, Card, List } from './board-changes.ts';
import type { BoardStore } from './board-store.ts';
import { Chip, Due } from './card-facts.tsx';
import { Checklist } from './checklist.tsx';
import { DescriptionForm, LeftDraft } from './description.tsx';
import { DeleteButton, Dialog } from './dialog.tsx';
import { places, Select, TitleForm } from './dialog-parts.tsx';
import { focusSoon } from './focus.ts';
import { LabelPicker } from './labels.tsx';
import { StatusSelect } from './status.tsx';
import { strings } from './strings.ts';

interface CardDialogProps {
  board: Board;
  store: BoardStore;
  /** Why the board, and with it the card's details, could not be read. */
  problem: string;
  list: List;
  card: Card;
  index: number;
  canEdit: boolean;
  /** Starts at the list to move it to. */
  toMove: boolean;
  actions: Actions;
  onClose: () => void;
}

export function CardDialog(props: CardDialogProps) {
  const { board, store, problem, list, card, index, canEdit, toMove, actions, onClose } = props;
  useEffect(() => {
    if (toMove) document.querySelector<HTMLElement>('[data-focus="move"]')?.focus();
  }, [toMove]);
  const { details } = card;
  const reading = !details && (
    <>
      <p role="status">{problem || strings.loading}</p>
      {problem && (
        <button type="button" className="quiet" onClick={() => void store.retry()}>
          {strings.tryAgain}
        </button>
      )}
    </>
  );
  return (
    <Dialog title={card.title} wide={canEdit} onClose={onClose}>
      {(close) =>
        canEdit ? (
          <div className="columns">
            <div>
              <TitleForm
                title={card.title}
                close={close}
                onSave={(title) => {
                  actions.renameCard(card, title);
                }}
              />
              {details && <DescriptionForm {...{ store, details }} cardId={card.id} />}
              {reading}
              {details && <Checklist {...{ canEdit, actions }} cardId={card.id} items={details.checklist} />}
            </div>
            <div className="side">
              <section aria-label={strings.statusTitle}>
                <h3>{strings.statusTitle}</h3>
                <StatusSelect {...{ card, canEdit, actions }} />
              </section>
              <DueForm {...{ card, actions }} />
              <LabelPicker {...{ card, actions }} labels={board.labels} />
              <MoveForm {...{ board, list, card, index, actions, close }} />
              <section aria-label={strings.deleteCard}>
                <DeleteButton
                  label={strings.deleteCard}
                  question={strings.askCard(card.title)}
                  onDelete={() => {
                    close();
                    actions.deleteCard(card);
                  }}
                />
              </section>
            </div>
          </div>
        ) : (
          <>
            <p className="facts">
              <StatusSelect {...{ card, canEdit, actions }} />
              <Due card={card} />
              {board.labels
                .filter((l) => card.labels.includes(l.id))
                .map((l) => (
                  <Chip key={l.id} label={l} />
                ))}
            </p>
            {reading}
            <LeftDraft store={store} cardId={card.id} />
            {details?.description && (
              <>
                <h3>{strings.description}</h3>
                <p className="text">{details.description}</p>
              </>
            )}
            {details && details.checklist.length > 0 && (
              <Checklist {...{ canEdit, actions }} cardId={card.id} items={details.checklist} />
            )}
          </>
        )
      }
    </Dialog>
  );
}

/** How long after the last key or pick a date is saved: typing one gives a new date at each key. */
const DATE_PAUSE_MS = 800;

function DueForm({ card, actions }: { card: Card; actions: Actions }) {
  const id = useId();
  /** What is in the box until it is saved; `due` is the date it stands for, undefined when it is none. */
  const [typed, setTyped] = useState<{ text: string; due: string | null | undefined } | null>(null);
  const [problem, setProblem] = useState('');
  const finish = useRef(() => undefined as unknown);
  useEffect(() => {
    finish.current = () => {
      if (!typed) return;
      setTyped(null);
      if (typed.due === undefined) setProblem(strings.enterDate);
      else if (typed.due !== card.due) actions.setDue(card, typed.due);
    };
  });
  useEffect(() => {
    if (typed?.due === undefined) return;
    const timer = setTimeout(() => finish.current(), DATE_PAUSE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [typed]);
  // Closed right after picking.
  useEffect(() => () => void finish.current(), []);
  return (
    <section aria-label={strings.dueDate}>
      <div className="field">
        <label htmlFor={id}>{strings.dueDate}</label>
        <input
          id={id}
          type="date"
          min="1900-01-01"
          max="9999-12-31"
          value={typed?.text ?? card.due ?? ''}
          data-focus="due"
          onChange={(e) => {
            const { value, validity } = e.target;
            setProblem('');
            // Half a date reads as none, and a year being typed as one long ago.
            setTyped({ text: value, due: validity.valid ? value || null : undefined });
          }}
          onBlur={() => finish.current()}
        />
      </div>
      <p role="alert" className="problem">
        {problem}
      </p>
      <p className="facts">{card.due ? <Due card={card} /> : strings.noDate}</p>
      {card.due && (
        <button
          type="button"
          className="quiet"
          onClick={() => {
            // The button goes with the date.
            focusSoon('due');
            actions.setDue(card, null);
          }}
        >
          {strings.removeDate}
        </button>
      )}
    </section>
  );
}

interface MoveFormProps {
  board: Board;
  list: List;
  card: Card;
  index: number;
  actions: Actions;
  close: () => void;
}

function MoveForm({ board, list, card, index, actions, close }: MoveFormProps) {
  const [listId, setListId] = useState(list.id);
  const [place, setPlace] = useState(index);
  const others = board.lists.find((l) => l.id === listId)?.cards.filter((c) => c.id !== card.id).length ?? 0;
  const at = Math.min(place, others);
  return (
    <section aria-label={strings.moveCard}>
      <h3>{strings.moveCard}</h3>
      <Select
        label={strings.list}
        focusKey="move"
        value={listId}
        options={board.lists.map((l) => [l.id, l.title])}
        onPick={(next) => {
          setListId(next);
          setPlace(next === list.id ? index : 0);
        }}
      />
      <Select
        label={strings.place}
        value={String(at)}
        options={places(others + 1)}
        onPick={(next) => {
          setPlace(Number(next));
        }}
      />
      <button
        type="button"
        className="outline"
        onClick={() => {
          close();
          actions.moveCard(card.id, listId, at);
        }}
      >
        {strings.move}
      </button>
    </section>
  );
}
