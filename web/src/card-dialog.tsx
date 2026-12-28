import { useEffect, useId, useRef, useState } from 'react';
import type { Person } from '../../shared/src/api.ts';
import type { Actions } from './board-actions.ts';
import type { Board, Card, List } from './board-changes.ts';
import type { BoardStore } from './board-store.ts';
import { Chip, Due } from './card-facts.tsx';
import { Checklist } from './checklist.tsx';
import { Comments } from './comments.tsx';
import { DescriptionForm, LeftDraft } from './description.tsx';
import { DeleteButton, Dialog } from './dialog.tsx';
import { places, Select, TitleForm } from './dialog-parts.tsx';
import { draftsOnCard } from './drafts.ts';
import { Face } from './face.tsx';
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
  const on = board.members.filter((m) => card.assignees.includes(m.id));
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
              <Comments
                {...{ store, canEdit }}
                members={board.members}
                cardId={card.id}
                isOwner={board.role === 'owner'}
              />
            </div>
            <div className="side">
              <section aria-label={strings.statusTitle}>
                <h3>{strings.statusTitle}</h3>
                <StatusSelect {...{ card, canEdit, actions }} />
              </section>
              <MemberPicker {...{ card, actions }} members={board.members} />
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
            {on.length > 0 && <p>{strings.onCard(on.map((m) => m.name).join(', '))}</p>}
            {reading}
            {draftsOnCard(store.userId, store.id, card.id).map((key) => (
              <LeftDraft key={key} store={store} cardId={key} />
            ))}
            {details?.description && (
              <>
                <h3>{strings.description}</h3>
                <p className="text">{details.description}</p>
              </>
            )}
            {details && details.checklist.length > 0 && (
              <Checklist {...{ canEdit, actions }} cardId={card.id} items={details.checklist} />
            )}
            <Comments {...{ store, canEdit }} members={board.members} cardId={card.id} isOwner={false} />
          </>
        )
      }
    </Dialog>
  );
}

/** Which of the board's members are on the card. */
function MemberPicker({ card, members, actions }: { card: Card; members: Person[]; actions: Actions }) {
  return (
    <section aria-label={strings.members}>
      <h3>{strings.members}</h3>
      <div className="picker">
        {members.map((member) => (
          <label key={member.id} className="check">
            <input
              type="checkbox"
              checked={card.assignees.includes(member.id)}
              onChange={(e) => {
                actions.setAssignee(card, member, e.target.checked);
              }}
            />
            <Face {...member} />{' '}
            <span>
              {member.name}
              {member.about && <span className="hint">{strings.statusIs(member.about)}</span>}
            </span>
          </label>
        ))}
      </div>
    </section>
  );
}

/** How long after the last key or pick a date is saved: typing one gives a new date at each key. */
const DATE_PAUSE_MS = 800;

function DueForm({ card, actions }: { card: Card; actions: Actions }) {
  const id = useId();
  /** What is in the box until it is saved. */
  const [typed, setTyped] = useState<string | null>(null);
  const [problem, setProblem] = useState('');
  /** Saves a whole date that is waiting for the pause to end. */
  const flush = useRef<(() => void) | null>(null);

  function save(due: string | null): void {
    flush.current = null;
    setTyped(null);
    if (due !== card.due) actions.setDue(card, due);
  }

  useEffect(() => {
    if (typed === null || !flush.current) return;
    const timer = setTimeout(() => flush.current?.(), DATE_PAUSE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [typed]);
  useEffect(() => {
    // The card or the tab may close right after picking. Before the page's own check for unsaved changes.
    const now = () => flush.current?.();
    window.addEventListener('beforeunload', now, true);
    return () => {
      window.removeEventListener('beforeunload', now, true);
      now();
    };
  }, []);
  return (
    <section aria-label={strings.dueDate}>
      <div className="field">
        <label htmlFor={id}>{strings.dueDate}</label>
        <input
          id={id}
          type="date"
          min="1900-01-01"
          max="9999-12-31"
          value={typed ?? card.due ?? ''}
          data-focus="due"
          onChange={(e) => {
            const { value, validity } = e.target;
            setProblem('');
            // Half a date is not valid, nor is a year being typed: that reads as one long ago.
            flush.current = validity.valid
              ? () => {
                  save(value || null);
                }
              : null;
            setTyped(value);
          }}
          onBlur={(e) => {
            // Asked again: going from half a date to none is no change to React.
            const { value, validity } = e.target;
            if (validity.valid) {
              save(value || null);
            } else {
              flush.current = null;
              setTyped(null);
              setProblem(card.due ? strings.dateKept : strings.enterDate);
            }
          }}
        />
      </div>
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
      {/* Last, so that it moves nothing that is being pressed. */}
      <p role="alert" className="problem">
        {problem}
      </p>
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
