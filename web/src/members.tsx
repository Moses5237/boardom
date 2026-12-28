import { useCallback, useEffect, useRef, useState } from 'react';
import type { InviteRequest, Member, Members, PendingInvite, Role, RoleChange } from '../../shared/src/api.ts';
import { LIMITS } from '../../shared/src/limits.ts';
import { call } from './api.ts';
import { CallError } from './call-error.ts';
import { DeleteButton, Dialog } from './dialog.tsx';
import { Field, Form } from './form.tsx';
import { initials } from './initials.ts';
import { strings } from './strings.ts';
import { tintOf } from './tint.ts';

interface MembersDialogProps {
  boardId: string;
  userId: string;
  isOwner: boolean;
  /** The person's own role changed: the board shows other buttons now. */
  onOwnRole: () => void;
  onLeft: () => void;
  onClose: () => void;
}

export function MembersDialog({ boardId, userId, isOwner, onOwnRole, onLeft, onClose }: MembersDialogProps) {
  const [found, setFound] = useState<Members | null>(null);
  const [problem, setProblem] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  const latest = useRef(0);

  const load = useCallback(async () => {
    const mine = ++latest.current;
    const answer = await call<Members>('GET', `boards/${boardId}/members`);
    if (mine === latest.current) setFound(answer);
  }, [boardId]);

  /** Does it, then shows what the server has now, also when it was refused. */
  const attempt = useCallback(
    async (act?: () => Promise<unknown>): Promise<boolean> => {
      let why = '';
      const note = (err: unknown) => (why ||= err instanceof CallError ? err.message : strings.unexpected);
      await act?.().catch(note);
      const refused = why !== '';
      await load().catch(note);
      setProblem(why);
      return !refused;
    },
    [load],
  );
  useEffect(() => void attempt(), [attempt]);

  async function setRole(member: Member, role: Role): Promise<void> {
    const change: RoleChange = { role };
    const ok = await attempt(() => call('PATCH', `boards/${boardId}/members/${member.id}`, change));
    if (ok && member.id === userId) onOwnRole();
  }

  /** Its row goes, and with it the button that has the focus. */
  async function remove(path: string): Promise<void> {
    if (await attempt(() => call('DELETE', path))) heading.current?.focus();
  }

  async function leave(close: () => void): Promise<void> {
    try {
      await call('DELETE', `boards/${boardId}/members/${userId}`);
    } catch (err) {
      // 404: they were taken off meanwhile, which is what they want.
      if (!(err instanceof CallError && err.code === 'not_found')) {
        setProblem(err instanceof CallError ? err.message : strings.unexpected);
        return;
      }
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
              <h3 ref={heading} tabIndex={-1}>
                {strings.onBoard}
              </h3>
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
                        onPick={(role) => void setRole(m, role)}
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
                        onDelete={() => void remove(`boards/${boardId}/members/${m.id}`)}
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
                          onClick={() => void remove(`invites/${i.id}`)}
                        >
                          {strings.remove}
                        </button>
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {isOwner && <InviteForm boardId={boardId} onDone={load} />}
              <div className="leave">
                <DeleteButton
                  label={strings.leaveBoard}
                  confirm={strings.leave}
                  question={strings.askLeave}
                  onDelete={() => void leave(close)}
                />
              </div>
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
        <div className="field">
          <RoleSelect label={strings.role} value={role} roles={['editor', 'viewer']} onPick={setRole} />
        </div>
      </Form>
      <p role="status" className="hint">
        {sent}
      </p>
    </section>
  );
}
