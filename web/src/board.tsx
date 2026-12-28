import { useCallback, useEffect, useRef, useState } from 'react';
import type { Label, Person } from '../../shared/src/api.ts';
import { useActions } from './board-actions.ts';
import type { Actions, News } from './board-actions.ts';
import type { MyBoards } from './board-list.ts';
import { BoardDialog, ListDialog } from './board-dialogs.tsx';
import { findCard } from './board-changes.ts';
import { dropIndex, isOn, matching, NO_FILTER, stillThere } from './filter.ts';
import { FilterBar } from './filter-bar.tsx';
import { forgetBoard, useBoard } from './board-state.ts';
import type { Card, List } from './board-changes.ts';
import { CardDialog } from './card-dialog.tsx';
import { CardFacts, Faces } from './card-facts.tsx';
import { useCardDrops, useDraggableCard, useDroppableList } from './drag.ts';
import type { Drop } from './drag.ts';
import { LeftDraft } from './description.tsx';
import { draftsOn, draftsOnCard, dropCardDrafts, dropDraftsOn, warnAbout } from './drafts.ts';
import { ConfirmDialog, Dialog } from './dialog.tsx';
import { useKeepFocus } from './focus.ts';
import { Link, Page } from './form.tsx';
import { Icon } from './icons.tsx';
import { LabelsDialog } from './labels.tsx';
import { useLive } from './live-link.ts';
import { Loading } from './loading.tsx';
import { MembersDialog } from './members.tsx';
import { Menu } from './menu.tsx';
import { go } from './navigation.ts';
import { NewsBar } from './news.tsx';
import { QuickAdd } from './quick-add.tsx';
import { StatusSelect } from './status.tsx';
import { strings } from './strings.ts';
import { tintOf } from './tint.ts';

/** How many lists a card's menu names. */
const MENU_LISTS = 5;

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

/** To the card, when someone moved it to another list, or else to a heading that can be reached. */
function besideLost(was: Element): HTMLElement | null {
  const card = was.closest<HTMLElement>('[data-card]')?.dataset['card'];
  const moved = card && document.querySelector<HTMLElement>(`[data-focus="card:${card}"]`);
  return moved || document.querySelector<HTMLElement>('dialog[open] h2') || document.querySelector('h1');
}

/** A short break is nothing to worry anyone with. */
const BREAK_MS = 10_000;

function LiveNote() {
  const live = useLive();
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (live) return undefined;
    const timer = setTimeout(() => {
      setLate(true);
    }, BREAK_MS);
    return () => {
      clearTimeout(timer);
      setLate(false);
    };
  }, [live]);
  return (
    <p role="status" className="hint">
      {late && strings.notLive}
    </p>
  );
}

interface BoardPageProps {
  id: string;
  /** The card that a notification led to. */
  cardId: string | null;
  userId: string;
  mine: MyBoards;
}

export function BoardPage({ id, cardId, userId, mine }: BoardPageProps) {
  const store = useBoard(id, userId);
  const { board, gone, problem, refused, unsaved } = store.state;
  const [news, setNews] = useState<News | null>(null);
  const [openCard, setOpenCard] = useState<string | null>(null);
  /** Its menu asked where to move it. */
  const [toMove, setToMove] = useState(false);
  /** The card whose menu asked to delete it. */
  const [asked, setAsked] = useState<string | null>(null);
  const [settings, setSettings] = useState(false);
  const [labels, setLabels] = useState(false);
  const [members, setMembers] = useState(false);
  const [wanted, setWanted] = useState(NO_FILTER);
  /** Cards made or changed here since the filter was set. They show until it is changed: one that went at the
   *  first step would take the focus along, and seem lost. */
  const [touched, setTouched] = useState<ReadonlySet<string>>(new Set());
  const touch = useCallback((id: string) => {
    setTouched((now) => new Set([...now, id]));
  }, []);
  const filter = board ? stillThere(wanted, board) : wanted;
  // It doesn't come back by itself.
  if (filter.label !== wanted.label || filter.person !== wanted.person) setWanted(filter);
  const matches = matching(filter);
  const isShown = (card: Card) => matches(card) || touched.has(card.id);
  const latest = useRef(isShown);
  useEffect(() => {
    latest.current = isShown;
  });
  const focus = useFocusAfterDrawing();
  const actions = useActions(store, id, { tell: setNews, focus, touch, isShown: (card) => latest.current(card) });
  useKeepFocus(besideLost);

  const { named, load } = mine;
  const title = board?.title;
  const unread = mine.boards === null;
  useEffect(() => {
    if (title === undefined) return;
    named(id, title);
    // Once this board could be read, so can the others.
    if (unread) load();
  }, [id, title, unread, named, load]);

  /** The card in the address, once it was looked for. */
  const [looked, setLooked] = useState<string | null>(null);
  const led = useRef<string | null>(null);
  useEffect(() => {
    const before = led.current;
    led.current = cardId;
    if (cardId === null) {
      if (before === null) return;
      // Back was pressed. Of a card that is gone, the text was shown.
      if (store.state.board && !findCard(store.state.board, before)) dropCardDrafts(userId, id, before);
      setOpenCard((now) => (now === before ? null : now));
      focus(`card:${before}`);
      return;
    }
    setOpenCard(cardId);
    setToMove(false);
    void store.openCard(cardId).then(() => {
      setLooked(cardId);
    });
  }, [cardId, store, focus, userId, id]);

  /** The title of the open card, for when someone deletes it. */
  const shown = useRef({ id: '', title: '' });
  const openTitle = board && openCard !== null ? findCard(board, openCard)?.card.title : undefined;
  useEffect(() => {
    if (openCard === null || openTitle === undefined) return;
    shown.current = { id: openCard, title: openTitle };
    store.onScreen = openCard;
  }, [store, openCard, openTitle]);
  useEffect(
    () => () => {
      store.onScreen = null;
    },
    [store, openCard],
  );

  // Deleted here: its window goes with it, and in Firefox before it can say that it closed.
  const deletedHere =
    board !== null &&
    openCard !== null &&
    openTitle === undefined &&
    shown.current.id === openCard &&
    store.has(openCard);
  useEffect(() => {
    if (!deletedHere) return;
    setOpenCard(null);
    if (cardId === null) return;
    led.current = null;
    go(`/b/${id}`, 'replace');
  }, [deletedHere, cardId, id]);

  const { moveCard } = actions;
  useCardDrops(
    useCallback(
      ({ cardId, listId, before }: Drop) => {
        const list = store.state.board?.lists.find((l) => l.id === listId);
        const index = list && dropIndex(list, latest.current, cardId, before);
        if (typeof index === 'number') moveCard(cardId, listId, index);
      },
      [store, moveCard],
    ),
  );

  useEffect(() => {
    if (gone) warnAbout(id, false);
  }, [gone, id]);

  const retry = () => {
    focus('heading');
    void store.retry();
  };

  if (gone) {
    return (
      <Page title={strings.boards}>
        <p role="alert">{strings.boardGone}</p>
        {refused.map((text, i) => (
          <p key={i}>{text}</p>
        ))}
        {draftsOn(userId, id).map((cardId) => (
          <LeftDraft key={cardId} store={store} cardId={cardId} />
        ))}
        <Link to="/">{strings.boards}</Link>
      </Page>
    );
  }
  if (!board) {
    if (!problem) return <Loading />;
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
  const asking = asked === null ? null : findCard(board, asked);
  const undoable = !news?.undo || findCard(board, news.undo.cardId) !== null;
  const cards = board.lists.flatMap((l) => l.cards);
  const [done, total] = [cards.filter((c) => c.status === 'done').length, cards.length];
  const closeCard = (cardKey: string) => {
    setOpenCard(null);
    // The browser gives the focus back to the card, unless it was drawn anew: someone's change took it out of
    // the filter, and perhaps back.
    // Chrome leaves it in the closed window for a moment.
    const at = document.activeElement;
    if (at === document.body || at?.closest('dialog:not([open])')) focus(cardKey);
    if (cardId === null) return;
    // Not Back: the focus is moved here.
    led.current = null;
    // Nothing was pressed here to go back to.
    focus(cardKey);
    go(`/b/${id}`, 'replace');
  };
  const above = (
    <p className="crumbs">
      <Link to="/">{strings.boards}</Link> <span aria-hidden="true">/</span> <i className={`swatch ${tintOf(id)}`} />{' '}
      <span>{board.title}</span>
    </p>
  );
  const tools = (
    <div className="row tools">
      {!canEdit && <p className="tag">{strings.viewOnly}</p>}
      <button
        type="button"
        className="outline"
        onClick={() => {
          setMembers(true);
        }}
      >
        <Faces people={board.members} /> {strings.members}
      </button>
      {canEdit && (
        <button
          type="button"
          className="outline"
          onClick={() => {
            setLabels(true);
          }}
        >
          <Icon name="tag" /> {strings.labels}
        </button>
      )}
      {board.role === 'owner' && (
        <button
          type="button"
          className="outline"
          onClick={() => {
            setSettings(true);
          }}
        >
          <Icon name="sliders" /> {strings.boardMenu}
        </button>
      )}
    </div>
  );
  return (
    <Page title={board.title} className="board" above={above} tools={tools}>
      {total > 0 && (
        <div className="progress">
          <progress aria-label={strings.progress} max={total} value={done} />
          <p className="hint">{strings.cardsDone(done, total)}</p>
        </div>
      )}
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
      {cardId !== null && looked === cardId && !problem && !findCard(board, cardId) && shown.current.id !== cardId && (
        <p role="alert" className="problem">
          {strings.cardGone}
        </p>
      )}
      {!problem && <LiveNote />}
      {(total > 0 || isOn(filter)) && (
        <FilterBar
          {...{ board, filter, total }}
          shown={cards.filter(isShown).length}
          onChange={(next) => {
            setWanted(next);
            setTouched(new Set());
          }}
        />
      )}
      {board.lists.length === 0 && <p className="empty">{strings.noLists}</p>}
      <div className="lists">
        {board.lists.map((list, index) => (
          <ListColumn
            key={list.id}
            {...{ list, index, canEdit, actions }}
            shown={list.cards.filter(isShown)}
            count={board.lists.length}
            others={board.lists.filter((l) => l !== list)}
            labels={board.labels}
            members={board.members}
            onOpen={(cardId, move = false) => {
              setOpenCard(cardId);
              setToMove(move);
              void store.openCard(cardId);
            }}
            onDelete={setAsked}
            onLost={(typed) => {
              const now = store.state.board;
              if (!now) store.refuse(strings.addingOf(typed), strings.boardGone);
              else if (!now.lists.some((l) => l.id === list.id)) {
                store.refuse(strings.addingOf(typed), strings.listDeleted);
              }
            }}
          />
        ))}
        {canEdit && (
          <section className="list new-list">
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
          {...{ board, store, problem, actions, canEdit, toMove }}
          {...open}
          onClose={() => {
            closeCard(`card:${open.card.id}`);
          }}
        />
      )}
      {/* Someone else did that. While this person's own is being saved, the store still has it. */}
      {openCard !== null && !open && shown.current.id === openCard && !store.has(openCard) && (
        <Dialog
          title={shown.current.title}
          onClose={() => {
            dropCardDrafts(userId, id, openCard);
            focus('heading');
            closeCard('heading');
          }}
        >
          {() => (
            <>
              <p role="alert">{strings.cardDeleted}</p>
              {draftsOnCard(userId, id, openCard).map((key) => (
                <LeftDraft key={key} store={store} cardId={key} />
              ))}
            </>
          )}
        </Dialog>
      )}
      {asking && (
        <ConfirmDialog
          title={strings.deleteCard}
          question={strings.askCard(asking.card.title)}
          onDelete={() => {
            actions.deleteCard(asking.card);
          }}
          onClose={() => {
            setAsked(null);
          }}
        />
      )}
      {members && (
        <MembersDialog
          {...{ boardId: id, userId, role: board.role, members: board.members }}
          hasDrafts={draftsOn(userId, id).length > 0}
          onStale={() => void store.load()}
          onLeave={async () => {
            const before = store.state.refused.length;
            if (!(await store.finish())) return strings.finishFirst;
            // Gone meanwhile: the page says so, with what was not saved.
            if (store.state.gone) return strings.boardGone;
            return store.state.refused.slice(before).join(' ');
          }}
          onLeft={() => {
            dropDraftsOn(userId, id);
            forgetBoard(id);
            go('/', 'replace');
          }}
          onClose={() => {
            setMembers(false);
            // Who can be put on a card may have changed.
            void store.load();
          }}
        />
      )}
      {labels && canEdit && (
        <LabelsDialog
          {...{ board, actions }}
          onClose={() => {
            setLabels(false);
          }}
        />
      )}
      {settings && board.role === 'owner' && (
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
  /** Its cards that the filter lets through. */
  shown: Card[];
  labels: Label[];
  members: Person[];
  index: number;
  count: number;
  /** Where its cards can be sent. */
  others: List[];
  canEdit: boolean;
  actions: Actions;
  onOpen: (cardId: string, move?: boolean) => void;
  onDelete: (cardId: string) => void;
  /** It goes while a card is being typed. */
  onLost: (typed: string) => void;
}

function ListColumn(props: ColumnProps) {
  const { list, shown, labels, members, index, count, others, canEdit, actions, onOpen, onDelete, onLost } = props;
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
        <i className={`marker ${tintOf(list.id)}`} />
        <h2>{list.title}</h2>
        <span
          className="count"
          aria-label={
            shown.length < list.cards.length
              ? strings.cardsShown(shown.length, list.cards.length)
              : strings.cardCount(list.cards.length)
          }
          role="img"
        >
          {shown.length < list.cards.length && `${shown.length}/`}
          {list.cards.length}
        </span>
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
            <Icon name="more" />
          </button>
        )}
      </div>
      {shown.length > 0 && (
        <ul>
          {shown.map((card) => (
            <CardFace
              key={card.id}
              {...{ card, labels, members, others, canEdit, actions, onOpen, onDelete }}
              marked={over?.before === card.id}
            />
          ))}
        </ul>
      )}
      {canEdit && (
        <QuickAdd
          label={strings.newCardTitle(list.title)}
          button={strings.addCard}
          focusKey={`add:${list.id}`}
          onAdd={(title) => actions.addCard(list.id, title)}
          onLost={onLost}
        />
      )}
      {settings && canEdit && (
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
  labels: Label[];
  members: Person[];
  others: List[];
  /** A dragged card would land before this one. */
  marked: boolean;
  canEdit: boolean;
  actions: Actions;
  onOpen: (cardId: string, move?: boolean) => void;
  onDelete: (cardId: string) => void;
}

function CardFace({ card, labels, members, others, marked, canEdit, actions, onOpen, onDelete }: FaceProps) {
  const item = useRef<HTMLLIElement>(null);
  const dragging = useDraggableCard(item, card.id, canEdit);
  const open = () => {
    onOpen(card.id);
  };
  return (
    <li
      ref={item}
      className={`card ${card.status}`}
      data-card={card.id}
      data-edge={marked ? 'top' : undefined}
      data-dragging={dragging || undefined}
    >
      <div className="card-top">
        <StatusSelect {...{ card, canEdit, actions }} />
        {canEdit && (
          <Menu
            label={strings.cardMenu(card.title)}
            items={[
              { text: strings.open, icon: 'open', run: open },
              // More would not fit: the card's window has them all.
              ...(others.length > MENU_LISTS
                ? [
                    {
                      text: strings.moveOn,
                      icon: 'move' as const,
                      run: () => {
                        onOpen(card.id, true);
                      },
                    },
                  ]
                : others.map((l) => ({
                    text: strings.moveTo(l.title),
                    icon: 'move' as const,
                    key: l.id,
                    run: () => {
                      actions.moveCard(card.id, l.id, l.cards.length);
                    },
                  }))),
              {
                text: strings.deleteCard,
                icon: 'bin',
                danger: true,
                run: () => {
                  onDelete(card.id);
                },
              },
            ]}
          />
        )}
      </div>
      <button type="button" className="card-title" data-focus={`card:${card.id}`} onClick={open}>
        {card.title}
      </button>
      <CardFacts {...{ card, labels, members }} />
    </li>
  );
}
