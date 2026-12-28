import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { Comment, CommentList, Person } from '../../shared/src/api.ts';
import { LIMITS } from '../../shared/src/limits.ts';
import { call } from './api.ts';
import type { BoardStore } from './board-store.ts';
import type { BoardNews } from '../../shared/src/live.ts';
import { CallError } from './call-error.ts';
import { putComment, readAgain as merge, removeComment } from './comment-changes.ts';
import { Face } from './face.tsx';
import { timeText } from './days.ts';
import { LeftDraft } from './description.tsx';
import { ConfirmDialog } from './dialog.tsx';
import { useKeepFocus } from './focus.ts';
import { draftsOnCard, keepDraft, readDraft } from './drafts.ts';
import { Menu } from './menu.tsx';
import type { MenuItem } from './menu.tsx';
import { strings } from './strings.ts';

/** The board changed under them: a card or comment is gone, or they may do less now. */
const STALE = new Set(['forbidden', 'not_found']);
const messageOf = (err: unknown) => (err instanceof CallError ? err.message : strings.unexpected);

type Change = (list: CommentList) => CommentList;

const withNews = (list: CommentList, news: BoardNews): CommentList => {
  if (news.kind !== 'card') return list;
  if (news.commentGone) return removeComment(list, news.commentGone);
  return news.comment ? putComment(list, news.comment) : list;
};

interface CommentsProps {
  store: BoardStore;
  cardId: string;
  /** Whose pictures are shown. */
  members: Person[];
  canEdit: boolean;
  isOwner: boolean;
}

/** What people say on a card, oldest first. */
export function Comments({ store, cardId, members, canEdit, isOwner }: CommentsProps) {
  const { userId, id: boardId } = store;
  const [found, setFound] = useState<CommentList | null>(null);
  const [problem, setProblem] = useState('');
  const changed = () =>
    draftsOnCard(userId, boardId, cardId)
      .map((key) => key.split('/')[1])
      .filter((id): id is string => id !== undefined && id !== 'new');
  /** Those that were being changed when the card closed open again. */
  const [editing, setEditing] = useState<ReadonlySet<string>>(() => new Set(changed()));
  const [failed, setFailed] = useState({ id: '', text: '' });
  const [asking, setAsking] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const reads = useRef(0);
  const loaded = useRef(false);
  /** Of each read under way, what changed since it began: the answer may be from before it. */
  const since = useRef(new Set<Change[]>());
  const path = `cards/${cardId}/comments`;

  const apply = useCallback((change: Change) => {
    for (const changes of since.current) changes.push(change);
    setFound((now) => now && change(now));
  }, []);
  const read = useCallback(
    async (query: string) => {
      const changes: Change[] = [];
      since.current.add(changes);
      try {
        return { answer: await call<CommentList>('GET', `${path}${query}`, undefined, userId), changes };
      } finally {
        since.current.delete(changes);
      }
    },
    [path, userId],
  );

  const load = useCallback(async (): Promise<void> => {
    const mine = ++reads.current;
    try {
      const { answer, changes } = await read('');
      if (mine !== reads.current) return;
      loaded.current = true;
      setFound((now) => changes.reduce((list, change) => change(list), merge(now, answer)));
      setProblem('');
    } catch (err) {
      if (mine === reads.current) setProblem(messageOf(err));
    }
  }, [read]);
  useEffect(() => void load(), [load]);
  useEffect(
    () =>
      store.onNews((news) => {
        if (news === null) void load();
        else if (news.kind === 'card' && news.card.id === cardId) apply((now) => withNews(now, news));
      }),
    [store, cardId, load, apply],
  );

  const lineOf = (id?: string) => list.current?.querySelector(`[data-comment="${id}"]`);

  // Someone deleted the comment that has the focus.
  useKeepFocus((was) => (was.closest('[data-comment]') ? heading.current : null));

  /** To the comment's menu, or the heading where there is none, once it is drawn. */
  function focusOn(id?: string): void {
    requestAnimationFrame(() => {
      (lineOf(id)?.querySelector('button') ?? heading.current)?.focus();
    });
  }

  function edit(id: string, yes: boolean): void {
    setEditing((now) => new Set(yes ? [...now, id] : [...now].filter((o) => o !== id)));
  }

  async function older(first: Comment): Promise<void> {
    try {
      const { answer, changes } = await read(`?at=${first.at}&before=${first.id}`);
      setProblem('');
      setFound((now) => {
        // Unless the newest were read again meanwhile, and these no longer come right before them.
        if (now?.comments[0]?.id !== first.id) return now;
        // Only once each, and only what is still there.
        const shown = new Set(now.comments.map((c) => c.id));
        const further = answer.comments.filter((c) => !shown.has(c.id));
        const whole = { comments: [...further, ...now.comments], more: answer.more };
        return changes.reduce((list, change) => change(list), whole);
      });
      // Its button may be gone, and the older ones start here.
      heading.current?.focus();
    } catch (err) {
      setProblem(messageOf(err));
    }
  }

  /** Nothing is wrong with this one any more. */
  function settle(id: string): void {
    setFailed((now) => (now.id === id ? { id: '', text: '' } : now));
  }

  /** Only this one: whatever else changed on the page meanwhile stays. */
  async function readAgain({ id, at, text }: Comment): Promise<void> {
    try {
      const { comments } = await call<CommentList>('GET', `${path}?at=${at + 1}`, undefined, userId);
      const kept = comments.find((c) => c.id === id);
      settle(id);
      setFound((now) => {
        if (!now) return now;
        // Not there: someone deleted it.
        if (!kept) return { ...now, comments: now.comments.filter((c) => c.id !== id) };
        return { ...now, comments: now.comments.map((c) => (c.id === id && c.text === text ? kept : c)) };
      });
    } catch (err) {
      setFailed({ id, text: messageOf(err) });
    }
  }

  /** What was refused may mean that the board on the page is an old one. */
  function refused(err: unknown): void {
    if (err instanceof CallError && STALE.has(err.code)) void store.load();
  }

  async function remove(id: string): Promise<void> {
    try {
      await call('DELETE', `comments/${id}`, undefined, userId).catch((err: unknown) => {
        // Gone already: an earlier answer may have been lost.
        if (!(err instanceof CallError) || err.code !== 'not_found') throw err;
      });
      keepDraft(userId, boardId, `${cardId}/${id}`, null);
      setFailed({ id: '', text: '' });
      const at = found?.comments.findIndex((c) => c.id === id) ?? -1;
      const next = found?.comments[at + 1] ?? found?.comments[at - 1];
      // Unless they went on elsewhere meanwhile.
      const focused = document.activeElement;
      // The heading has it when the news came before this answer.
      const stayed = focused === document.body || focused === heading.current || lineOf(id)?.contains(focused);
      apply((now) => removeComment(now, id));
      if (stayed) focusOn(next?.id);
      // The card says how many there are.
      await store.refresh();
    } catch (err) {
      setFailed({ id, text: messageOf(err) });
      refused(err);
    }
  }

  const first = found?.comments[0];
  return (
    <section aria-label={strings.comments} className="comments">
      <h3 ref={heading} tabIndex={-1}>
        {strings.comments}
      </h3>
      <p role="alert" className="problem">
        {problem}
      </p>
      {!found && !problem && <p role="status">{strings.loading}</p>}
      {!found && problem && (
        <button
          type="button"
          className="outline"
          onClick={() => {
            // The button goes once they are read.
            heading.current?.focus();
            void load();
          }}
        >
          {strings.tryAgain}
        </button>
      )}
      {found?.comments.length === 0 && <p className="hint">{strings.noComments}</p>}
      {found?.more && first && (
        <button type="button" className="quiet" onClick={() => void older(first)}>
          {strings.older}
        </button>
      )}
      {/* Of comments that are gone, or further back than is shown. */}
      {canEdit &&
        found &&
        changed()
          .filter((id) => !found.comments.some((c) => c.id === id))
          .map((id) => <LeftDraft key={id} store={store} cardId={`${cardId}/${id}`} />)}
      <ul ref={list}>
        {found?.comments.map((c) => (
          <li key={c.id} data-comment={c.id}>
            <OneComment
              comment={c}
              writer={members.find((m) => m.id === c.by?.id)}
              canChange={canEdit && c.by?.id === userId}
              canDelete={canEdit && (isOwner || c.by?.id === userId)}
              problem={failed.id === c.id ? failed.text : ''}
              onEdit={() => {
                edit(c.id, true);
              }}
              onDelete={() => {
                setAsking(c.id);
              }}
            >
              {editing.has(c.id) && canEdit && (
                <CommentForm
                  {...{ store, refused }}
                  draftKey={`${cardId}/${c.id}`}
                  text={c.text}
                  submit={strings.saveComment}
                  onSend={async (text) => {
                    await call('PATCH', `comments/${c.id}`, { text }, userId);
                    settle(c.id);
                    apply((now) => ({
                      ...now,
                      comments: now.comments.map((o) =>
                        o.id === c.id ? { ...o, text, edited: o.edited || o.text !== text } : o,
                      ),
                    }));
                  }}
                  onDone={(stayed, unsure) => {
                    edit(c.id, false);
                    // Also when it could not be read after an earlier Cancel.
                    if (unsure || failed.id === c.id) void readAgain(c);
                    if (stayed) focusOn(c.id);
                  }}
                />
              )}
            </OneComment>
          </li>
        ))}
      </ul>
      {canEdit && (
        <CommentForm
          {...{ store, refused }}
          draftKey={`${cardId}/new`}
          text=""
          submit={strings.addComment}
          onSend={async (text, id) => {
            const made = await call<Comment>('POST', path, { id, text }, userId);
            // An answer that is still on its way may be from before it.
            if (!loaded.current) void load();
            apply((now) => putComment(now, made));
            // The card says how many there are.
            void store.refresh();
          }}
        />
      )}
      {asking && (
        <ConfirmDialog
          title={strings.deleteComment}
          question={strings.askComment}
          onDelete={() => void remove(asking)}
          onClose={() => {
            setAsking(null);
          }}
        />
      )}
    </section>
  );
}

interface OneProps {
  comment: Comment;
  /** When they are still on the board. */
  writer: Person | undefined;
  canChange: boolean;
  canDelete: boolean;
  /** Why it could not be deleted. */
  problem: string;
  onEdit: () => void;
  onDelete: () => void;
  /** The form, while it is being changed. */
  children: ReactNode;
}

function OneComment({ comment, writer, canChange, canDelete, problem, onEdit, onDelete, children }: OneProps) {
  const { by, at, edited, text } = comment;
  const name = by?.name ?? strings.someone;
  const items: MenuItem[] = [];
  if (canChange) items.push({ text: strings.edit, icon: 'edit', run: onEdit });
  if (canDelete) items.push({ text: strings.delete, icon: 'bin', danger: true, run: onDelete });
  return (
    <>
      <div className="line">
        <div className="by">
          <Face id={by?.id ?? ''} name={name} {...writer} />
          <div>
            <strong>{name}</strong>{' '}
            <span className="hint">
              <time dateTime={new Date(at).toISOString()}>{timeText(at)}</time>
              {edited && ` · ${strings.edited}`}
            </span>
          </div>
        </div>
        {items.length > 0 && <Menu label={strings.commentMenu(name, timeText(at))} items={items} />}
      </div>
      {problem && (
        <p role="alert" className="problem">
          {problem}
        </p>
      )}
      {children || <p className="text">{text}</p>}
    </>
  );
}

interface FormProps {
  store: BoardStore;
  draftKey: string;
  /** What it starts from. */
  text: string;
  submit: string;
  /** The id stays the same when the same text is sent again, so a lost answer makes no second comment. */
  onSend: (text: string, id: string) => Promise<void>;
  /** For one that is being changed: ends that. Says whether the focus is still in the form, and whether the
   *  server may have another text than the page, since an answer was lost. */
  onDone?: (stayed: boolean, unsure: boolean) => void;
  refused: (err: unknown) => void;
}

/** What is typed stays until the server has it. */
function CommentForm({ store, draftKey, text, submit, onSend, onDone, refused }: FormProps) {
  const id = useId();
  const box = useRef<HTMLTextAreaElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const [left] = useState(() => readDraft(store.userId, store.id, draftKey));
  const tried = useRef({ id: left?.id ?? '', text: left?.text ?? '' });
  const [busy, setBusy] = useState(false);
  const [typed, setTyped] = useState(left?.text ?? text);
  const [problem, setProblem] = useState('');
  const isEdit = onDone !== undefined;

  // One that opens again by itself, with what was typed, takes the focus from nobody.
  const chosen = isEdit && left === null;
  useEffect(() => {
    if (chosen) box.current?.focus();
  }, [chosen]);

  function keep(next: string): void {
    setTyped(next);
    const { id: sentId, text: sent } = tried.current;
    keepDraft(
      store.userId,
      store.id,
      draftKey,
      next === text ? null : { text: next, revision: 0, ...(sentId && next === sent && { id: sentId }) },
    );
  }

  async function send(): Promise<void> {
    if (busy) return;
    box.current?.focus();
    if (!typed.trim()) {
      setProblem(strings.enterComment);
      return;
    }
    setBusy(true);
    setProblem('');
    if (!tried.current.id || tried.current.text !== typed) tried.current = { id: crypto.randomUUID(), text: typed };
    const { id: sentId } = tried.current;
    // Kept with its id: the card or the tab may close before the answer comes.
    if (!isEdit) keepDraft(store.userId, store.id, draftKey, { text: typed, revision: 0, id: sentId });
    try {
      // Also when nothing seems changed: after a lost answer the server may have another text.
      await onSend(typed, sentId);
      tried.current = { id: '', text: '' };
      // Unless they typed on while it was being sent.
      const now = box.current ? box.current.value : readDraft(store.userId, store.id, draftKey)?.text;
      if (now !== typed) return;
      keepDraft(store.userId, store.id, draftKey, null);
      if (!isEdit) setTyped('');
      onDone?.(form.current?.contains(document.activeElement) ?? false, false);
    } catch (err) {
      setProblem(messageOf(err));
      refused(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      ref={form}
      className={typed || isEdit ? 'comment-form open' : 'comment-form'}
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      <label htmlFor={id} className="unseen">
        {isEdit ? strings.editComment : strings.newComment}
      </label>
      <textarea
        ref={box}
        id={id}
        value={typed}
        placeholder={isEdit ? undefined : strings.newComment}
        maxLength={LIMITS.comment}
        onChange={(e) => {
          keep(e.target.value);
        }}
      />
      <p role="alert" className="problem">
        {problem}
      </p>
      {(typed || isEdit) && (
        <div className="row">
          <button type="submit" aria-disabled={busy}>
            {submit}
          </button>
          {onDone && (
            <button
              type="button"
              className="quiet"
              onClick={() => {
                keep(text);
                onDone(true, tried.current.id !== '');
              }}
            >
              {strings.cancel}
            </button>
          )}
        </div>
      )}
    </form>
  );
}
