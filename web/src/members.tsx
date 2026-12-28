import { useCallback, useEffect, useRef, useState } from 'react';
import type { InviteRequest, Member, Members, PendingInvite, Role, RoleChange } from '../../shared/src/api.ts';
import { LIMITS } from '../../shared/src/limits.ts';
import { call } from './api.ts';
import { CallError } from './call-error.ts';
import { ConfirmDialog, DeleteButton, Dialog } from './dialog.tsx';
import { Select } from './dialog-parts.tsx';
import { Field, Form } from './form.tsx';
import { initials } from './initials.ts';
import { strings } from './strings.ts';
import { tintOf } from './tint.ts';

interface MembersDialogProps {
  boardId: string;
  userId: string;
  /** What the board on the page still thinks this person's role is. */
  role: Role;
  hasDrafts: boolean;
  /** The person's role is another one now, or they are off the board: it has to be read again. */
  onStale: () => void;
  /** Saves what is waiting. False when it can't. */
  onLeave: () => Promise<boolean>;
  onLeft: () => void;
  onClose: () => void;
}

const STALE = new Set(['forbidden', 'not_found']);
const messageOf = (err: unknown) => (err instanceof CallError ? err.message : strings.unexpected);
/** The answer to an earlier try may have been lost. */
const evenIfGone = (sent: Promise<unknown>) =>
  sent.catch((err: unknown) => {
    if (!(err instanceof CallError) || err.code !== 'not_found') throw err;
  });

export function MembersDialog(props: MembersDialogProps) {
  const { boardId, userId, role, hasDrafts, onStale, onLeave, onLeft, onClose } = props;
  const [found, setFound] = useState<Members | null>(null);
  const [problem, setProblem] = useState('');
  const [note, setNote] = useState('');
  const [leaveProblem, setLeaveProblem] = useState('');
  /** The lower role an owner picked for themselves, until they confirm it. */
  const [lower, setLower] = useState<Role | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const last = useRef<Promise<unknown>>(Promise.resolve());
  const own = found?.members.find((m) => m.id === userId)?.role;
  const isOwner = own === 'owner';

  const load = useCallback(async () => {
    setFound(await call<Members>('GET', `boards/${boardId}/members`));
  }, [boardId]);

  /** Does it, then shows what the server has now, also when it was refused. One after the other, so that the
   *  last one asked for is the last one done. */
  const attempt = useCallback(
    (act?: () => Promise<unknown>, done = ''): Promise<void> => {
      const run = async () => {
        let why = '';
        const failed = (err: unknown) => {
          why ||= messageOf(err);
          if (err instanceof CallError && STALE.has(err.code)) onStale();
        };
        setNote('');
        await act?.().catch(failed);
        const refused = why !== '';
        await load().catch(failed);
        setProblem(why);
        if (!refused) setNote(done);
      };
      const mine = last.current.then(run);
      last.current = mine;
      return mine;
    },
    // Only the first `onStale`: it does the same thing each time.
    [load],
  );
  useEffect(() => void attempt(), [attempt]);

  useEffect(() => {
    if (own && own !== role) onStale();
    // Told once for each new role that was read.
  }, [own]);

  useEffect(() => {
    // What had the focus may have gone: a row, a button, or a choice that is plain text now.
    if (document.activeElement === document.body) heading.current?.focus();
  }, [found]);

  function setRole(member: Member, wanted: Role): void {
    const change: RoleChange = { role: wanted };
    void attempt(() => call('PATCH', `boards/${boardId}/members/${member.id}`, change), strings.saved);
  }

  const remove = (path: string) => void attempt(() => evenIfGone(call('DELETE', path)));

  async function leave(close: () => void): Promise<void> {
    setLeaveProblem('');
    try {
      if (!(await onLeave())) {
        setLeaveProblem(strings.finishFirst);
        return;
      }
      await evenIfGone(call('DELETE', `boards/${boardId}/members/${userId}`));
    } catch (err) {
      setLeaveProblem(messageOf(err));
      return;
    }
    close();
    onLeft();
  }

  return (
    <Dialog title={strings.members} onClose={onClose}>
      {(close) => (
        <>
          <p role="alert" className="problem">
            {problem}
          </p>
          {!found && !problem && <p role="status">{strings.loading}</p>}
          {!found && problem && (
            <button type="button" className="outline" onClick={() => void attempt()}>
              {strings.tryAgain}
            </button>
          )}
          {found && (
            <>
              {isOwner && <InviteForm boardId={boardId} onDone={load} />}
              <h3 ref={heading} tabIndex={-1}>
                {strings.onBoard}
              </h3>
              <p role="status" className="hint">
                {note}
              </p>
              <ul className="rows people">
                {found.members.map((m) => (
                  <li key={m.id}>
                    <span className={`avatar ${tintOf(m.id)}`} aria-hidden="true">
                      {initials(m.name)}
                    </span>
                    <div className="who">
                      <span>{m.id === userId ? strings.you(m.name) : m.name}</span>
                      {m.email && <span className="hint">{m.email}</span>}
                    </div>
                    {isOwner ? (
                      <RoleSelect
                        label={strings.roleOf(m.name)}
                        value={m.role}
                        roles={['owner', 'editor', 'viewer']}
                        onPick={(wanted) => {
                          if (m.id === userId) setLower(wanted);
                          else setRole(m, wanted);
                        }}
                      />
                    ) : (
                      <span className="tag">{strings.roles[m.role]}</span>
                    )}
                    {isOwner && m.id !== userId && (
                      <DeleteButton
                        label={strings.remove}
                        name={strings.removeOf(m.name)}
                        confirm={strings.remove}
                        question={strings.askRemove(m.name)}
                        onDelete={() => {
                          remove(`boards/${boardId}/members/${m.id}`);
                        }}
                      />
                    )}
                  </li>
                ))}
              </ul>
              {found.invites.length > 0 && (
                <>
                  <h3>{strings.invited}</h3>
                  <ul className="rows people">
                    {found.invites.map((i) => (
                      <li key={i.id}>
                        <div className="who">
                          <span>{i.email}</span>
                        </div>
                        <span className="tag">{strings.roles[i.role]}</span>
                        <button
                          type="button"
                          className="quiet danger"
                          aria-label={strings.removeOf(i.email)}
                          onClick={() => {
                            remove(`invites/${i.id}`);
                          }}
                        >
                          {strings.remove}
                        </button>
                      </li>
                    ))}
                  </ul>
                </>
              )}
              <div className="leave">
                <p role="alert" className="problem">
                  {leaveProblem}
                </p>
                <DeleteButton
                  label={strings.leaveBoard}
                  confirm={strings.leave}
                  question={hasDrafts ? strings.askLeaveDrafts : strings.askLeave}
                  onDelete={() => void leave(close)}
                />
              </div>
              {lower && lower !== 'owner' && (
                <ConfirmDialog
                  title={strings.askLower}
                  question={strings.lowerNote}
                  confirm={strings.change}
                  onDelete={() => {
                    const me = found.members.find((m) => m.id === userId);
                    if (me) setRole(me, lower);
                  }}
                  onClose={() => {
                    setLower(null);
                  }}
                />
              )}
            </>
          )}
        </>
      )}
    </Dialog>
  );
}

function RoleSelect<R extends Role>(props: { label: string; value: R; roles: R[]; onPick: (role: R) => void }) {
  return (
    <select
      className="role"
      aria-label={props.label}
      value={props.value}
      onChange={(e) => {
        const picked = props.roles.find((r) => r === e.target.value);
        if (picked) props.onPick(picked);
      }}
    >
      {props.roles.map((r) => (
        <option key={r} value={r}>
          {strings.roles[r]}
        </option>
      ))}
    </select>
  );
}

const INVITED: InviteRequest['role'][] = ['editor', 'viewer'];

function InviteForm({ boardId, onDone }: { boardId: string; onDone: () => Promise<void> }) {
  const [role, setRole] = useState<InviteRequest['role']>('editor');
  const [sent, setSent] = useState('');
  // Sent again after a lost answer, it keeps its id, so it makes no second invite.
  const tried = useRef<PendingInvite>({ id: '', email: '', role });
  return (
    <section aria-label={strings.invite}>
      <h3>{strings.invite}</h3>
      <Form
        submit={strings.invite}
        onSubmit={async (field) => {
          setSent('');
          const email = field('invite').trim();
          if (tried.current.email !== email || tried.current.role !== role) {
            tried.current = { id: crypto.randomUUID(), email, role };
          }
          const made = await call<PendingInvite>('POST', `boards/${boardId}/invites`, tried.current);
          tried.current = { id: '', email: '', role };
          // The form goes back to its first choice too.
          setRole('editor');
          setSent(strings.invitedNote(made.email));
          // It was sent; the list can be read again later.
          await onDone().catch(() => undefined);
        }}
      >
        <Field
          label={strings.email}
          name="invite"
          type="email"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={LIMITS.email}
        />
        <Select
          label={strings.role}
          value={role}
          options={INVITED.map((r) => [r, strings.roles[r]])}
          onPick={(picked) => {
            setRole(INVITED.find((r) => r === picked) ?? role);
          }}
        />
      </Form>
      <p role="status" className="hint">
        {sent}
      </p>
    </section>
  );
}
