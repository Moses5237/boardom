import { useCallback, useEffect, useRef, useState } from 'react';
import type { SubmitEvent } from 'react';
import type { Board, Card, List } from '../../shared/src/api.ts';
import { LIMITS } from '../../shared/src/limits.ts';
import { call } from './api.ts';
import { useActions } from './board-actions.ts';
import type { Actions, News } from './board-actions.ts';
import { BoardDialog, CardDialog, ListDialog } from './board-dialogs.tsx';
import { addList, findCard, useBoard } from './board-state.ts';
import type { Change } from './board-state.ts';
import { useCardDrops, useDraggableCard, useDroppableList } from './drag.ts';
import type { Drop } from './drag.ts';
import { Link, Page } from './form.tsx';
import { StatusSelect } from './status.tsx';
import { strings } from './strings.ts';

const UNDO_MS = 8000;

export function BoardPage({ id }: { id: string }) {
  const { board, problem, change, retry } = useBoard(id);
  const [news, setNews] = useState<News | null>(null);
  const [openCard, setOpenCard] = useState<string | null>(null);
  const [settings, setSettings] = useState(false);
  const latest = useRef(board);
  latest.current = board;

  useEffect(() => {
    if (!news?.undo) return undefined;
    const timer = setTimeout(() => {
      setNews(null);
    }, UNDO_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [news]);

  const actions = useActions(change, latest, setNews);
  const { move } = actions;
  useCardDrops(
    useCallback(
      (drop: Drop) => {
        const index = latest.current && indexOfDrop(latest.current, drop);
        if (index !== null) move(drop.cardId, drop.listId, index);
      },
      [move],
    ),
  );

  if (!board) {
    if (!problem) return <p role="status">{strings.loading}</p>;
    const gone = problem.code === 'not_found';
    return (
      <Page title={strings.boards}>
        <p role="alert">{gone ? strings.boardGone : problem.message}</p>
        {gone ? (
          <Link to="/">{strings.boards}</Link>
        ) : (
          <button type="button" onClick={retry}>
            {strings.tryAgain}
          </button>
        )}
      </Page>
    );
  }

  const canEdit = board.role !== 'viewer';
  const open = openCard === null ? null : findCard(board, openCard);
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
          <p>{problem.message}</p>
          <button type="button" onClick={retry}>
            {strings.tryAgain}
          </button>
        </div>
      )}
      {board.lists.length === 0 && canEdit && <p>{strings.noLists}</p>}
      <div className="lists">
        {board.lists.map((list, index) => (
          <ListColumn
            key={list.id}
            {...{ list, index, change, canEdit, actions }}
            count={board.lists.length}
            onOpen={setOpenCard}
          />
        ))}
        {canEdit && (
          <section className="list">
            <QuickAdd
              label={strings.newListTitle}
              button={strings.addList}
              onAdd={(newId, title) => {
                const list = { id: newId, title };
                return change(
                  (b) => (b.lists.some((l) => l.id === newId) ? b : addList(b, { ...list, cards: [] })),
                  () => call('POST', `boards/${id}/lists`, list),
                );
              }}
            />
          </section>
        )}
      </div>
      <div role="status" className="news">
        {news && (
          <>
            <p>{news.text}</p>
            {news.undo && (
              <button type="button" className="quiet" onClick={news.undo}>
                {strings.undo}
              </button>
            )}
          </>
        )}
      </div>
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
          {...{ board, change }}
          onClose={() => {
            setSettings(false);
          }}
        />
      )}
    </Page>
  );
}

function indexOfDrop(board: Board, { cardId, listId, on }: Drop): number | null {
  const others = board.lists.find((l) => l.id === listId)?.cards.filter((c) => c.id !== cardId);
  if (!others) return null;
  const at = on ? others.findIndex((c) => c.id === on.cardId) : -1;
  // Dropped on itself: it stays where it is.
  if (on && at < 0) return null;
  if (!on) return others.length;
  return on.edge === 'top' ? at : at + 1;
}

interface ColumnProps {
  list: List;
  index: number;
  count: number;
  change: Change;
  canEdit: boolean;
  actions: Actions;
  onOpen: (cardId: string) => void;
}

function ListColumn({ list, index, count, change, canEdit, actions, onOpen }: ColumnProps) {
  const [settings, setSettings] = useState(false);
  const section = useRef<HTMLElement>(null);
  const over = useDroppableList(section, list.id, canEdit);
  return (
    <section ref={section} className={over ? 'list over' : 'list'} aria-label={list.title}>
      <div className="list-head">
        <h2>{list.title}</h2>
        <span className="hint">{strings.cardCount(list.cards.length)}</span>
        {canEdit && (
          <button
            type="button"
            className="quiet icon"
            aria-label={strings.listMenu(list.title)}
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
            <CardFace key={card.id} {...{ card, canEdit, actions, onOpen }} />
          ))}
        </ul>
      )}
      {canEdit && (
        <QuickAdd
          label={strings.newCardTitle(list.title)}
          button={strings.addCard}
          onAdd={(newId, title) => actions.add(list.id, newId, title)}
        />
      )}
      {settings && (
        <ListDialog
          {...{ list, index, count, change }}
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
  canEdit: boolean;
  actions: Actions;
  onOpen: (cardId: string) => void;
}

function CardFace({ card, canEdit, actions, onOpen }: FaceProps) {
  const item = useRef<HTMLLIElement>(null);
  const { edge, dragging } = useDraggableCard(item, card.id, canEdit);
  return (
    <li ref={item} className={`card ${card.status}`} data-edge={edge} data-dragging={dragging || undefined}>
      <button
        type="button"
        className="card-title"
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
  onAdd: (id: string, title: string) => Promise<boolean>;
}

/** A title and Enter. The text comes back if it could not be saved, and sending it again uses the same id,
 *  so it is not made twice when only the answer was lost. */
function QuickAdd(props: QuickAddProps) {
  const [title, setTitle] = useState('');
  const failed = useRef<{ id: string; title: string } | null>(null);
  function submit(e: SubmitEvent): void {
    e.preventDefault();
    const wanted = title.trim();
    if (!wanted) return;
    const id = failed.current?.title === wanted ? failed.current.id : crypto.randomUUID();
    failed.current = null;
    setTitle('');
    void props.onAdd(id, wanted).then((ok) => {
      if (ok) return;
      failed.current = { id, title: wanted };
      setTitle((now) => now || wanted);
    });
  }
  return (
    <form className="quick-add" onSubmit={submit}>
      <input
        aria-label={props.label}
        placeholder={props.label}
        autoComplete="off"
        maxLength={LIMITS.title}
        value={title}
        onChange={(e) => {
          setTitle(e.target.value);
        }}
      />
      <button type="submit" className="quiet">
        {props.button}
      </button>
    </form>
  );
}
