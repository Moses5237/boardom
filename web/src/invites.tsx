import { useCallback, useEffect, useRef, useState } from 'react';
import type { BoardSummary, InviteList } from '../../shared/src/api.ts';
import { call } from './api.ts';
import { CallError } from './call-error.ts';
import { link } from './live-link.ts';
import { go } from './navigation.ts';
import { strings } from './strings.ts';

/** The boards others invited this person to. Shows nothing when there are none. */
export function Invites({ onAnswered }: { onAnswered: () => void }) {
  const [invites, setInvites] = useState<InviteList['invites']>([]);
  const [problem, setProblem] = useState('');
  const busy = useRef(false);
  const latest = useRef(0);
  const load = useCallback(async () => {
    const mine = ++latest.current;
    const answer = await call<InviteList>('GET', 'invites');
    if (mine === latest.current) setInvites(answer.invites);
  }, []);
  useEffect(() => {
    // The boards below say it when nothing can be read.
    const look = () => {
      load().catch(() => undefined);
    };
    look();
    return link.onPerson(look);
  }, [load]);

  async function answer(act: () => Promise<unknown>): Promise<void> {
    if (busy.current) return;
    busy.current = true;
    setProblem('');
    try {
      await act();
    } catch (err) {
      setProblem(err instanceof CallError ? err.message : strings.unexpected);
      // It may have worked, with only the answer lost.
      onAnswered();
    } finally {
      busy.current = false;
    }
    // Its buttons go with it.
    document.querySelector('h1')?.focus();
    await load().catch(() => undefined);
  }

  return (
    <>
      <p role="alert" className="problem">
        {problem}
      </p>
      {invites.length > 0 && (
        <section className="invites" aria-labelledby="invites">
          <h2 id="invites">{strings.invites}</h2>
          <ul className="rows people">
            {invites.map(({ id, board, inviter, inviterEmail, role }) => (
              <li key={id}>
                <div className="who">
                  <span>{board}</span>
                  <span className="hint">{strings.invitedBy(inviter, inviterEmail)}</span>
                  <span className="hint">{strings.roles[role]}</span>
                </div>
                <button
                  type="button"
                  aria-label={strings.joinOf(board)}
                  onClick={() =>
                    void answer(async () => {
                      const joined = await call<BoardSummary>('POST', `invites/${id}/accept`);
                      go(`/b/${joined.id}`);
                    })
                  }
                >
                  {strings.join}
                </button>
                <button
                  type="button"
                  className="outline"
                  aria-label={strings.declineOf(board)}
                  onClick={() => void answer(() => call('POST', `invites/${id}/decline`))}
                >
                  {strings.decline}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
