import { useEffect, useRef, useState } from 'react';
import type { User } from '../../shared/src/api.ts';
import { call, logOut, setSession } from './api.ts';
import { CallError } from './call-error.ts';
import { finishChanges, forgetEverything } from './board-state.ts';
import { Form, Link, Page, PasswordField } from './form.tsx';
import { initials } from './initials.ts';
import { strings } from './strings.ts';

export function Account({ user }: { user: User }) {
  const [saved, setSaved] = useState(false);
  const status = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (saved) status.current?.focus();
  }, [saved]);
  const [problem, setProblem] = useState('');

  async function leave(everywhere: boolean): Promise<void> {
    setProblem('');
    try {
      if (!(await finishChanges())) {
        setProblem(strings.finishFirst);
        return;
      }
      await logOut(everywhere);
    } catch (err) {
      setProblem(err instanceof CallError ? err.message : strings.unexpected);
    }
  }

  return (
    <Page title={strings.account}>
      <section className="box">
        <div className="person">
          <span className="avatar" aria-hidden="true">
            {initials(user.name)}
          </span>
          <p>{strings.signedInAs(user.name, user.email)}</p>
        </div>
        <div className="row">
          <button type="button" className="outline" onClick={() => void leave(false)}>
            {strings.logout}
          </button>
          <button type="button" className="outline" onClick={() => void leave(true)}>
            {strings.logoutAll}
          </button>
        </div>
        <p role="alert" className="problem">
          {problem}
        </p>
      </section>
      <section className="box">
        <h2>{strings.changePassword}</h2>
        <p>{strings.changeNote}</p>
        <Form
          submit={strings.savePassword}
          onSubmit={async (field) => {
            setSaved(false);
            await call('POST', 'account/password', { current: field('current'), password: field('password') });
            setSaved(true);
          }}
        >
          <PasswordField label={strings.currentPassword} name="current" show={strings.showCurrentPassword} />
          <PasswordField label={strings.newPassword} name="password" show={strings.showNewPassword} isNew />
        </Form>
        <p role="status" ref={status} tabIndex={-1}>
          {saved && strings.passwordSaved}
        </p>
      </section>
      <section className="box">
        <h2>{strings.deleteAccount}</h2>
        <p>{strings.deleteAccountNote}</p>
        <Form
          submit={strings.deleteAccount}
          danger
          onSubmit={async (field) => {
            await call('POST', 'account/delete', { current: field('current') });
            forgetEverything();
            setSession(null);
          }}
        >
          <PasswordField label={strings.passwordToDelete} name="current" show={strings.showPasswordToDelete} />
        </Form>
      </section>
      <nav>
        <Link to="/privacy">{strings.privacy}</Link>
      </nav>
    </Page>
  );
}
