import { useState } from 'react';
import type { Board, Card, List } from '../../shared/src/api.ts';
import { LIMITS } from '../../shared/src/limits.ts';
import { CallError } from './api.ts';
import type { Actions } from './board-actions.ts';
import { DeleteButton, Dialog } from './dialog.tsx';
import { Field, Form } from './form.tsx';
import { StatusSelect } from './status.tsx';
import { strings } from './strings.ts';

// Each action closes the dialog first and changes the board after, so the change decides on the focus.

interface TitleFormProps {
  title: string;
  close: () => void;
  onSave: (title: string) => void;
}

function TitleForm({ title, close, onSave }: TitleFormProps) {
  return (
    <Form
      submit={strings.save}
      onSubmit={(field) => {
        const wanted = field('title').trim();
        if (!wanted) return Promise.reject(new CallError('bad_title', strings.enterTitle));
        close();
        if (wanted !== title) onSave(wanted);
        return Promise.resolve();
      }}
    >
      <Field label={strings.title} name="title" defaultValue={title} autoComplete="off" maxLength={LIMITS.title} />
    </Form>
  );
}

function Select(props: { label: string; value: string; options: [string, string][]; onPick: (value: string) => void }) {
  return (
    <label className="field">
      {props.label}
      <select
        value={props.value}
        onChange={(e) => {
          props.onPick(e.target.value);
        }}
      >
        {props.options.map(([value, text]) => (
          <option key={value} value={value}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
}

const places = (of: number): [string, string][] =>
  Array.from({ length: of }, (_, i) => [String(i), strings.placeOf(i + 1, of)]);

interface CardDialogProps {
  board: Board;
  list: List;
  card: Card;
  index: number;
  canEdit: boolean;
  actions: Actions;
  onClose: () => void;
}

export function CardDialog({ board, list, card, index, canEdit, actions, onClose }: CardDialogProps) {
  const [listId, setListId] = useState(list.id);
  const [place, setPlace] = useState(index);
  const others = board.lists.find((l) => l.id === listId)?.cards.filter((c) => c.id !== card.id).length ?? 0;
  const at = Math.min(place, others);
  return (
    <Dialog title={card.title} onClose={onClose}>
      {(close) =>
        canEdit ? (
          <>
            <TitleForm
              title={card.title}
              close={close}
              onSave={(title) => {
                actions.renameCard(card, title);
              }}
            />
            <h3>{strings.moveCard}</h3>
            <Select
              label={strings.list}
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
              onClick={() => {
                close();
                actions.moveCard(card.id, listId, at);
              }}
            >
              {strings.move}
            </button>
            <h3>{strings.deleteCard}</h3>
            <DeleteButton
              label={strings.deleteCard}
              question={strings.askCard(card.title)}
              onDelete={() => {
                close();
                actions.deleteCard(card);
              }}
            />
          </>
        ) : (
          <StatusSelect {...{ card, canEdit, actions }} />
        )
      }
    </Dialog>
  );
}

interface ListDialogProps {
  list: List;
  index: number;
  count: number;
  actions: Actions;
  onClose: () => void;
}

export function ListDialog({ list, index, count, actions, onClose }: ListDialogProps) {
  const [place, setPlace] = useState(index);
  const { id, title, cards } = list;
  return (
    <Dialog title={title} onClose={onClose}>
      {(close) => (
        <>
          <TitleForm
            title={title}
            close={close}
            onSave={(wanted) => {
              actions.renameList(id, wanted);
            }}
          />
          {count > 1 && (
            <>
              <h3>{strings.moveList}</h3>
              <Select
                label={strings.place}
                value={String(place)}
                options={places(count)}
                onPick={(next) => {
                  setPlace(Number(next));
                }}
              />
              <button
                type="button"
                onClick={() => {
                  close();
                  if (place !== index) actions.moveList(id, title, place);
                }}
              >
                {strings.move}
              </button>
            </>
          )}
          <h3>{strings.deleteList}</h3>
          <DeleteButton
            label={strings.deleteList}
            question={
              cards.length ? strings.askList(title, strings.cardCount(cards.length)) : strings.askEmptyList(title)
            }
            onDelete={() => {
              close();
              actions.deleteList(id, title);
            }}
          />
        </>
      )}
    </Dialog>
  );
}

export function BoardDialog({ title, actions, onClose }: { title: string; actions: Actions; onClose: () => void }) {
  return (
    <Dialog title={strings.boardMenu} onClose={onClose}>
      {(close) => (
        <>
          <TitleForm title={title} close={close} onSave={actions.renameBoard} />
          <h3>{strings.deleteBoard}</h3>
          <DeleteButton
            label={strings.deleteBoard}
            question={strings.askBoard(title)}
            onDelete={() => {
              close();
              actions.deleteBoard(title);
            }}
          />
        </>
      )}
    </Dialog>
  );
}
