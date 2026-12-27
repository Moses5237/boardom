import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { Account } from './account.tsx';
import { CallError, currentSession, openSession, watchSession } from './api.ts';
import { Link, Page } from './form.tsx';
import { go, usePath } from './navigation.ts';
import { Forgot, Login, Signup } from './signed-out.tsx';
import { strings } from './strings.ts';

const SIGNED_OUT = new Map([
  ['/login', Login],
  ['/signup', Signup],
  ['/forgot', Forgot],
]);

export function App() {
  const path = usePath();
  const session = useSyncExternalStore(watchSession, currentSession);
  const [state, setState] = useState<'opening' | 'open' | 'failed'>('opening');

  const [problem, setProblem] = useState('');

  const open = useCallback(() => {
    openSession().then(
      () => {
        setState('open');
      },
      (err: unknown) => {
        setProblem(err instanceof CallError ? err.message : strings.unexpected);
        setState('failed');
      },
    );
  }, []);
  useEffect(open, [open]);

  const SignedOutPage = SIGNED_OUT.get(path);
  const target = session ? (SignedOutPage ? '/' : path) : SignedOutPage ? path : '/login';
  useEffect(() => {
    if (state === 'open') go(target, 'replace');
  }, [state, target]);

  if (state === 'opening') return <p role="status">{strings.loading}</p>;
  if (state === 'failed') {
    return (
      <Page title={strings.appName}>
        <p role="alert">{problem}</p>
        <button
          type="button"
          onClick={() => {
            setState('opening');
            open();
          }}
        >
          {strings.tryAgain}
        </button>
      </Page>
    );
  }
  if (!session) return SignedOutPage ? <SignedOutPage /> : null;
  if (target === '/') return <Account user={session.user} />;
  return (
    <Page title={strings.noPage}>
      <Link to="/">{strings.home}</Link>
    </Page>
  );
}
