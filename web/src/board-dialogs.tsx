import { useState } from 'react';
import type { Board, Card, List } from '../../shared/src/api.ts';
import { LIMITS } from '../../shared/src/limits.ts';
import { call } from './api.ts';
import type { Actions } from './board-actions.ts';
import { moveList, placeOf, removeList, renameList } from './board-state.ts';
import type { Change } from './board-state.ts';
import { DeleteButton, Dialog } from './dialog.tsx';
import { Field, Form } from './form.tsx';
import { go } from './navigation.ts';
import { StatusSelect } from './status.tsx';
import { strings } from './strings.ts';

function TitleForm({ title, onSave }: { title: string; onSave: (title: string) => void }) {
  return (
    <Form
      submit={strings.save}
      onSubmit={(field) => {
        const wanted = field('title').trim();
        if (wanted && wanted !== title) onSave(wanted);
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
  if (!canEdit) {
    return (
      <Dialog title={card.title} onClose={onClose}>
        <StatusSelect {...{ card, canEdit, actions }} />
      </Dialog>
    );
  }
  return (
    <Dialog title={card.title} onClose={onClose}>
      <TitleForm
        title={card.title}
        onSave={(title) => {
          actions.rename(card, title);
          onClose();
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
        value={String(Math.min(place, others))}
        options={places(others + 1)}
        onPick={(next) => {
          setPlace(Number(next));
        }}
      />
      <button
        type="button"
        onClick={() => {
          actions.move(card.id, listId, Math.min(place, others));
          onClose();
        }}
      >
        {strings.move}
      </button>
      <h3>{strings.deleteCard}</h3>
      <DeleteButton
        label={strings.deleteCard}
        question={strings.askCard(card.title)}
        onDelete={() => {
          actions.remove(card);
          onClose();
        }}
      />
    </Dialog>
  );
}

interface ListDialogProps {
  list: List;
  index: number;
  count: number;
  change: Change;
  onClose: () => void;
}

export function ListDialog({ list, index, count, change, onClose }: ListDialogProps) {
  const [place, setPlace] = useState(index);
  const { id, title, cards } = list;
  return (
    <Dialog title={title} onClose={onClose}>
      <TitleForm
        title={title}
        onSave={(wanted) => {
          void change(
            (b) => renameList(b, id, wanted),
            () => call('PATCH', `lists/${id}`, { title: wanted }),
          );
          onClose();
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
              void change(
                (b) => moveList(b, id, place),
                (b) => call('POST', `lists/${id}/move`, placeOf(b.lists, id)),
              );
              onClose();
            }}
          >
            {strings.move}
          </button>
        </>
      )}
      <h3>{strings.deleteList}</h3>
      <DeleteButton
        label={strings.deleteList}
        question={cards.length ? strings.askList(title, strings.cardCount(cards.length)) : strings.askEmptyList(title)}
        onDelete={() => {
          onClose();
          void change(
            (b) => removeList(b, id),
            () => call('DELETE', `lists/${id}`),
          );
        }}
      />
    </Dialog>
  );
}

export function BoardDialog({ board, change, onClose }: { board: Board; change: Change; onClose: () => void }) {
  return (
    <Dialog title={strings.boardMenu} onClose={onClose}>
      <TitleForm
        title={board.title}
        onSave={(title) => {
          void change(
            (b) => ({ ...b, title }),
            () => call('PATCH', `boards/${board.id}`, { title }),
          );
          onClose();
        }}
      />
      <h3>{strings.deleteBoard}</h3>
      <DeleteButton
        label={strings.deleteBoard}
        question={strings.askBoard(board.title)}
        onDelete={() => {
          onClose();
          void change(
            (b) => b,
            () => call('DELETE', `boards/${board.id}`),
          ).then((ok) => {
            if (ok) go('/', 'replace');
          });
        }}
      />
    </Dialog>
  );
}
