import { useState } from 'react';
import type { User } from '../../shared/src/api.ts';
import { CallError, logOut, postSignedIn } from './api.ts';
import { Form, Page, PasswordField } from './form.tsx';
import { strings } from './strings.ts';

export function Account({ user }: { user: User }) {
  const [saved, setSaved] = useState(0);
  const [problem, setProblem] = useState('');

  async function leave(everywhere: boolean): Promise<void> {
    setProblem('');
    try {
      await logOut(everywhere);
    } catch (err) {
      setProblem(err instanceof CallError ? err.message : strings.unexpected);
    }
  }

  return (
    <Page title={strings.account}>
      <p>{strings.signedInAs(user.name, user.email)}</p>
      <div className="row">
        <button type="button" onClick={() => void leave(false)}>
          {strings.logout}
        </button>
        <button type="button" className="quiet" onClick={() => void leave(true)}>
          {strings.logoutAll}
        </button>
      </div>
      <p role="alert" className="problem">
        {problem}
      </p>
      <h2>{strings.changePassword}</h2>
      <p>{strings.changeNote}</p>
      {/* A new key empties the fields once the password is saved. */}
      <Form
        key={saved}
        submit={strings.savePassword}
        onSubmit={async (field) => {
          await postSignedIn('account/password', { current: field('current'), password: field('password') });
          setSaved((n) => n + 1);
        }}
      >
        <PasswordField label={strings.currentPassword} name="current" />
        <PasswordField label={strings.newPassword} name="password" isNew />
      </Form>
      <p role="status">{saved > 0 && strings.passwordSaved}</p>
    </Page>
  );
}
