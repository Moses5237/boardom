import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { Comment, CommentList } from '../../shared/src/api.ts';
import { LIMITS } from '../../shared/src/limits.ts';
import { call } from './api.ts';
import type { BoardStore } from './board-store.ts';
import { CallError } from './call-error.ts';
import { Face } from './card-facts.tsx';
import { timeText } from './days.ts';
import { ConfirmDialog } from './dialog.tsx';
import { draftsOnCard, keepDraft, readDraft } from './drafts.ts';
import { Menu } from './menu.tsx';
import type { MenuItem } from './menu.tsx';
import { strings } from './strings.ts';

/** The board changed under them: a card or comment is gone, or they may do less now. */
const STALE = new Set(['forbidden', 'not_found']);
const messageOf = (err: unknown) => (err instanceof CallError ? err.message : strings.unexpected);

interface CommentsProps {
  store: BoardStore;
  cardId: string;
  canEdit: boolean;
  isOwner: boolean;
}

/** What people say on a card, oldest first. */
export function Comments({ store, cardId, canEdit, isOwner }: CommentsProps) {
  const { userId, id: boardId } = store;
  const [found, setFound] = useState<CommentList | null>(null);
  const [problem, setProblem] = useState('');
  /** One that was being changed when the card closed opens again. */
  const [editing, setEditing] = useState(
    () =>
      draftsOnCard(userId, boardId, cardId)
        .map((key) => key.split('/')[1])
        .find((id) => id && id !== 'new') ?? null,
  );
  const [asking, setAsking] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const reads = useRef(0);
  const path = `cards/${cardId}/comments`;

  const load = useCallback(async (): Promise<void> => {
    const mine = ++reads.current;
    try {
      const answer = await call<CommentList>('GET', path, undefined, userId);
      if (mine !== reads.current) return;
      setFound(answer);
      setProblem('');
    } catch (err) {
      if (mine === reads.current) setProblem(messageOf(err));
    }
  }, [path, userId]);
  useEffect(() => void load(), [load]);

  async function older(first: string): Promise<void> {
    const mine = ++reads.current;
    try {
      const answer = await call<CommentList>('GET', `${path}?before=${first}`, undefined, userId);
      if (mine !== reads.current) return;
      setProblem('');
      setFound((now) => now && { comments: [...answer.comments, ...now.comments], more: answer.more });
      // Its button may be gone, and the older ones start here.
      heading.current?.focus();
    } catch (err) {
      if (mine === reads.current) setProblem(messageOf(err));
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
      setProblem('');
      setFound((now) => now && { ...now, comments: now.comments.filter((c) => c.id !== id) });
      heading.current?.focus();
      // The card says how many there are.
      await store.load();
    } catch (err) {
      setProblem(messageOf(err));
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
        <button type="button" className="outline" onClick={() => void load()}>
          {strings.tryAgain}
        </button>
      )}
      {found?.comments.length === 0 && <p className="hint">{strings.noComments}</p>}
      {found?.more && first && (
        <button type="button" className="quiet" onClick={() => void older(first.id)}>
          {strings.older}
        </button>
      )}
      <ul>
        {found?.comments.map((c) => (
          <li key={c.id}>
            <OneComment
              comment={c}
              canChange={canEdit && c.by?.id === userId}
              canDelete={canEdit && (isOwner || c.by?.id === userId)}
              onEdit={() => {
                setEditing(c.id);
              }}
              onDelete={() => {
                setAsking(c.id);
              }}
            >
              {editing === c.id && canEdit && (
                <CommentForm
                  {...{ store, refused }}
                  draftKey={`${cardId}/${c.id}`}
                  text={c.text}
                  submit={strings.saveComment}
                  onSend={async (text) => {
                    await call('PATCH', `comments/${c.id}`, { text }, userId);
                    setFound(
                      (now) =>
                        now && {
                          ...now,
                          comments: now.comments.map((o) => (o.id === c.id ? { ...o, text, edited: true } : o)),
                        },
                    );
                  }}
                  onDone={() => {
                    setEditing(null);
                    heading.current?.focus();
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
            setFound((now) => now && { ...now, comments: [...now.comments.filter((c) => c.id !== made.id), made] });
            // The card says how many there are.
            void store.load();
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
  canChange: boolean;
  canDelete: boolean;
  onEdit: () => void;
  onDelete: () => void;
  /** The form, while it is being changed. */
  children: ReactNode;
}

function OneComment({ comment, canChange, canDelete, onEdit, onDelete, children }: OneProps) {
  const { by, at, edited, text } = comment;
  const name = by?.name ?? strings.someone;
  const items: MenuItem[] = [];
  if (canChange) items.push({ text: strings.edit, icon: 'edit', run: onEdit });
  if (canDelete) items.push({ text: strings.delete, icon: 'bin', danger: true, run: onDelete });
  return (
    <>
      <div className="line">
        <div className="by">
          <Face id={by?.id ?? ''} name={name} />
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
  /** For one that is being changed: ends that. */
  onDone?: () => void;
  refused: (err: unknown) => void;
}

/** What is typed stays until the server has it. */
function CommentForm({ store, draftKey, text, submit, onSend, onDone, refused }: FormProps) {
  const id = useId();
  const box = useRef<HTMLTextAreaElement>(null);
  const tried = useRef({ id: '', text: '' });
  const busy = useRef(false);
  const [typed, setTyped] = useState(() => readDraft(store.userId, store.id, draftKey)?.text ?? text);
  const [problem, setProblem] = useState('');
  const isEdit = onDone !== undefined;

  useEffect(() => {
    if (isEdit) box.current?.focus();
  }, [isEdit]);

  function keep(next: string): void {
    setTyped(next);
    keepDraft(store.userId, store.id, draftKey, next === text ? null : { text: next, revision: 0 });
  }

  async function send(): Promise<void> {
    if (busy.current) return;
    box.current?.focus();
    if (!typed.trim()) {
      setProblem(strings.enterComment);
      return;
    }
    busy.current = true;
    setProblem('');
    if (tried.current.text !== typed) tried.current = { id: crypto.randomUUID(), text: typed };
    try {
      await onSend(typed, tried.current.id);
      tried.current = { id: '', text: '' };
      // Unless they typed on while it was being sent.
      if (isEdit || box.current?.value === typed) {
        keepDraft(store.userId, store.id, draftKey, null);
        setTyped(text);
      }
      onDone?.();
    } catch (err) {
      setProblem(messageOf(err));
      refused(err);
    } finally {
      busy.current = false;
    }
  }

  return (
    <form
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
          <button type="submit">{submit}</button>
          {onDone && (
            <button
              type="button"
              className="quiet"
              onClick={() => {
                keep(text);
                onDone();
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
