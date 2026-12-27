import { useCallback, useEffect, useRef, useState } from 'react';
import type { SubmitEvent } from 'react';
import type { Card, List } from '../../shared/src/api.ts';
import { LIMITS } from '../../shared/src/limits.ts';
import { useActions } from './board-actions.ts';
import type { Actions, News } from './board-actions.ts';
import { BoardDialog, CardDialog, ListDialog } from './board-dialogs.tsx';
import { findCard, useBoard } from './board-state.ts';
import { useCardDrops, useDraggableCard, useDroppableList } from './drag.ts';
import type { Drop } from './drag.ts';
import { Link, Page } from './form.tsx';
import { NewsBar } from './news.tsx';
import { StatusSelect } from './status.tsx';
import { strings } from './strings.ts';

/** Moves the focus once a change is drawn: to the element with that `data-focus`, or else the heading. */
function useFocusAfterDrawing(): (key: string) => void {
  const next = useRef<string | null>(null);
  useEffect(() => {
    if (next.current === null) return;
    const element = document.querySelector<HTMLElement>(`[data-focus="${next.current}"]`);
    next.current = null;
    (element ?? document.querySelector('h1'))?.focus();
  });
  return useCallback((key) => {
    next.current = key;
  }, []);
}

export function BoardPage({ id, userId }: { id: string; userId: string }) {
  const store = useBoard(id, userId);
  const { board, gone, problem, refused, unsaved } = store.state;
  const [news, setNews] = useState<News | null>(null);
  const [openCard, setOpenCard] = useState<string | null>(null);
  const [settings, setSettings] = useState(false);
  const focus = useFocusAfterDrawing();
  const actions = useActions(store, id, setNews, focus);

  const { moveCard } = actions;
  useCardDrops(
    useCallback(
      ({ cardId, listId, before }: Drop) => {
        const list = store.state.board?.lists.find((l) => l.id === listId);
        const others = list?.cards.filter((c) => c.id !== cardId) ?? [];
        const index = others.findIndex((c) => c.id === before);
        moveCard(cardId, listId, index < 0 ? others.length : index);
      },
      [store, moveCard],
    ),
  );

  const retry = () => {
    focus('heading');
    void store.retry();
  };

  if (gone) {
    return (
      <Page title={strings.boards}>
        <p role="alert">{strings.boardGone}</p>
        <Link to="/">{strings.boards}</Link>
      </Page>
    );
  }
  if (!board) {
    if (!problem) return <p role="status">{strings.loading}</p>;
    return (
      <Page title={strings.boards}>
        <p role="alert">{problem}</p>
        <button type="button" onClick={retry}>
          {strings.tryAgain}
        </button>
      </Page>
    );
  }

  const canEdit = board.role !== 'viewer';
  const open = openCard === null ? null : findCard(board, openCard);
  const undoable = !news?.undo || findCard(board, news.undo.cardId) !== null;
  return (
    <Page title={board.title} wide>
      <div className="row tools">
        {!canEdit && <p>{strings.viewOnly}</p>}
        {board.role === 'owner' && (
          <button
            type="button"
            className="quiet"
            onClick={() => {
              setSettings(true);
            }}
          >
            {strings.boardMenu}
          </button>
        )}
      </div>
      {problem && (
        <div role="alert" className="banner">
          <p>
            {problem} {unsaved > 0 && strings.unsaved(unsaved)}
          </p>
          <button type="button" onClick={retry}>
            {strings.tryAgain}
          </button>
        </div>
      )}
      {refused.length > 0 && (
        <div role="alert" className="banner">
          <div>
            {refused.map((text, i) => (
              <p key={i}>{text}</p>
            ))}
          </div>
          <button
            type="button"
            className="quiet"
            onClick={() => {
              focus('heading');
              store.forgetRefused();
            }}
          >
            {strings.close}
          </button>
        </div>
      )}
      {board.lists.length === 0 && (
        <p>
          {strings.noLists} {canEdit && strings.addFirstList}
        </p>
      )}
      <div className="lists">
        {board.lists.map((list, index) => (
          <ListColumn
            key={list.id}
            {...{ list, index, canEdit, actions }}
            count={board.lists.length}
            onOpen={setOpenCard}
          />
        ))}
        {canEdit && (
          <section className="list">
            <QuickAdd
              label={strings.newListTitle}
              button={strings.addList}
              focusKey="add:list"
              onAdd={actions.addList}
            />
          </section>
        )}
      </div>
      <NewsBar news={undoable ? news : null} />
      {open && (
        <CardDialog
          key={open.card.id}
          {...{ board, actions, canEdit }}
          {...open}
          onClose={() => {
            setOpenCard(null);
          }}
        />
      )}
      {settings && (
        <BoardDialog
          title={board.title}
          actions={actions}
          onClose={() => {
            setSettings(false);
          }}
        />
      )}
    </Page>
  );
}

interface ColumnProps {
  list: List;
  index: number;
  count: number;
  canEdit: boolean;
  actions: Actions;
  onOpen: (cardId: string) => void;
}

function ListColumn({ list, index, count, canEdit, actions, onOpen }: ColumnProps) {
  const [settings, setSettings] = useState(false);
  const section = useRef<HTMLElement>(null);
  const over = useDroppableList(section, list.id, canEdit);
  return (
    <section
      ref={section}
      className={over ? (over.before === null ? 'list over end' : 'list over') : 'list'}
      aria-label={list.title}
    >
      <div className="list-head">
        <h2>{list.title}</h2>
        <span className="hint">{strings.cardCount(list.cards.length)}</span>
        {canEdit && (
          <button
            type="button"
            className="quiet icon"
            aria-label={strings.listMenu(list.title)}
            data-focus={`list:${list.id}`}
            onClick={() => {
              setSettings(true);
            }}
          >
            ⋯
          </button>
        )}
      </div>
      {list.cards.length > 0 && (
        <ul>
          {list.cards.map((card) => (
            <CardFace key={card.id} {...{ card, canEdit, actions, onOpen }} marked={over?.before === card.id} />
          ))}
        </ul>
      )}
      {canEdit && (
        <QuickAdd
          label={strings.newCardTitle(list.title)}
          button={strings.addCard}
          focusKey={`add:${list.id}`}
          onAdd={(title) => actions.addCard(list.id, title)}
        />
      )}
      {settings && (
        <ListDialog
          {...{ list, index, count, actions }}
          onClose={() => {
            setSettings(false);
          }}
        />
      )}
    </section>
  );
}

interface FaceProps {
  card: Card;
  /** A dragged card would land before this one. */
  marked: boolean;
  canEdit: boolean;
  actions: Actions;
  onOpen: (cardId: string) => void;
}

function CardFace({ card, marked, canEdit, actions, onOpen }: FaceProps) {
  const item = useRef<HTMLLIElement>(null);
  const dragging = useDraggableCard(item, card.id, canEdit);
  return (
    <li
      ref={item}
      className={`card ${card.status}`}
      data-card={card.id}
      data-edge={marked ? 'top' : undefined}
      data-dragging={dragging || undefined}
    >
      <button
        type="button"
        className="card-title"
        data-focus={`card:${card.id}`}
        onClick={() => {
          onOpen(card.id);
        }}
      >
        {card.title}
      </button>
      <StatusSelect {...{ card, canEdit, actions }} />
    </li>
  );
}

interface QuickAddProps {
  label: string;
  button: string;
  focusKey: string;
  onAdd: (title: string) => Promise<boolean>;
}

/** A title and Enter. A title that is turned down comes back, unless the next one is being typed. */
function QuickAdd({ label, button, focusKey, onAdd }: QuickAddProps) {
  const [title, setTitle] = useState('');
  function submit(e: SubmitEvent): void {
    e.preventDefault();
    const wanted = title.trim();
    if (!wanted) return;
    setTitle('');
    void onAdd(wanted).then((ok) => {
      if (!ok) setTitle((now) => now || wanted);
    });
  }
  return (
    <form className="quick-add" onSubmit={submit}>
      <input
        aria-label={label}
        placeholder={label}
        data-focus={focusKey}
        autoComplete="off"
        maxLength={LIMITS.title}
        value={title}
        onChange={(e) => {
          setTitle(e.target.value);
        }}
      />
      <button type="submit" className="quiet">
        {button}
      </button>
    </form>
  );
}
