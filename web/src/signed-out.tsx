import { useEffect, useState } from 'react';
import type { CodeSent, Session, Site } from '../../shared/src/api.ts';
import { LIMITS } from '../../shared/src/limits.ts';
import { get, post, postOnce, setSession } from './api.ts';
import { CodeField, EmailField, Field, Form, Link, Page, PasswordField } from './form.tsx';
import { strings } from './strings.ts';

interface Sent {
  id: string;
  email: string;
}

/** The request a mailed code belongs to. Kept for the tab, since a phone may drop the page while the
 *  person is in their mail app. */
function useSent(key: string): [Sent | null, (sent: Sent | null) => void] {
  const [sent, setSent] = useState<Sent | null>(() => {
    const saved = sessionStorage.getItem(key);
    return saved ? (JSON.parse(saved) as Sent) : null;
  });
  return [
    sent,
    (next) => {
      if (next) sessionStorage.setItem(key, JSON.stringify(next));
      else sessionStorage.removeItem(key);
      setSent(next);
    },
  ];
}

function StartAgain({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className="quiet" onClick={onClick}>
      {strings.startAgain}
    </button>
  );
}

export function Login() {
  return (
    <Page title={strings.login}>
      <Form
        submit={strings.login}
        onSubmit={async (field) => {
          setSession(await post<Session>('auth/login', { email: field('email').trim(), password: field('password') }));
        }}
      >
        <EmailField />
        <PasswordField label={strings.password} name="password" show={strings.showPassword} />
      </Form>
      <nav>
        <Link to="/forgot">{strings.forgot}</Link>
        <Link to="/signup">{strings.noAccount}</Link>
      </nav>
    </Page>
  );
}

export function Signup() {
  const [sent, setSent] = useSent('boardom-signup');
  const [open, setOpen] = useState<boolean | null>(null);
  useEffect(() => {
    // Only spares filling in a form that will be refused; if this fails, the form says so itself.
    get<Site>('site').then(
      (site) => {
        setOpen(site.signup);
      },
      () => {
        setOpen(true);
      },
    );
  }, []);

  if (sent) {
    return (
      <Page title={strings.checkMail}>
        <p>{strings.codeSentTo(sent.email)}</p>
        <Form
          submit={strings.confirm}
          onSubmit={async (field) => {
            const session = await postOnce<Session>('auth/confirm', { id: sent.id, code: field('code') });
            setSent(null);
            setSession(session);
          }}
        >
          <CodeField digits />
        </Form>
        <StartAgain
          onClick={() => {
            setSent(null);
          }}
        />
        <nav>
          <Link to="/login">{strings.backToLogin}</Link>
        </nav>
      </Page>
    );
  }
  if (open === null) return <p role="status">{strings.loading}</p>;
  return (
    <Page title={strings.signup}>
      {open ? (
        <Form
          submit={strings.signup}
          onSubmit={async (field) => {
            const email = field('email').trim();
            const request = { email, password: field('password'), name: field('name').trim() };
            setSent({ id: (await post<CodeSent>('auth/signup', request)).id, email });
          }}
        >
          <Field label={strings.name} name="name" autoComplete="name" maxLength={LIMITS.name} />
          <EmailField />
          <PasswordField label={strings.password} name="password" show={strings.showPassword} isNew />
        </Form>
      ) : (
        <p>{strings.signupClosed}</p>
      )}
      <nav>
        <Link to="/login">{strings.haveAccount}</Link>
        <Link to="/privacy">{strings.privacy}</Link>
      </nav>
    </Page>
  );
}

export function Forgot() {
  const [sent, setSent] = useSent('boardom-reset');
  if (sent) {
    return (
      <Page title={strings.resetTitle}>
        <p>{strings.resetSentTo(sent.email)}</p>
        <Form
          submit={strings.savePassword}
          onSubmit={async (field) => {
            const request = { id: sent.id, code: field('code'), password: field('password') };
            const session = await postOnce<Session>('auth/reset/confirm', request);
            setSent(null);
            setSession(session);
          }}
        >
          <CodeField digits={false} />
          <PasswordField label={strings.newPassword} name="password" show={strings.showNewPassword} isNew />
        </Form>
        <StartAgain
          onClick={() => {
            setSent(null);
          }}
        />
        <nav>
          <Link to="/login">{strings.backToLogin}</Link>
        </nav>
      </Page>
    );
  }
  return (
    <Page title={strings.forgot}>
      <Form
        submit={strings.sendCode}
        onSubmit={async (field) => {
          const email = field('email').trim();
          setSent({ id: (await post<CodeSent>('auth/reset/request', { email })).id, email });
        }}
      >
        <EmailField />
      </Form>
      <nav>
        <Link to="/login">{strings.backToLogin}</Link>
      </nav>
    </Page>
  );
}
