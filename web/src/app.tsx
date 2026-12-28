import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import type { User } from '../../shared/src/api.ts';
import { Account } from './account.tsx';
import { useBoardList } from './board-list.ts';
import type { MyBoards } from './board-list.ts';
import { BoardPage } from './board.tsx';
import { Boards } from './boards.tsx';
import { currentSession, openSession, readUser, watchSession } from './api.ts';
import { CallError } from './call-error.ts';
import { Link, Page } from './form.tsx';
import { go, usePath } from './navigation.ts';
import { link } from './live-link.ts';
import { Privacy } from './privacy.tsx';
import { Loading } from './loading.tsx';
import { Forgot, Login, Signup } from './signed-out.tsx';
import { SidePanel } from './side-panel.tsx';
import { strings } from './strings.ts';
import { Welcome } from './welcome.tsx';

const SIGNED_OUT = new Map([
  ['/login', Login],
  ['/signup', Signup],
  ['/forgot', Forgot],
]);

/** Open to everyone, logged in or not. */
const PRIVACY = '/privacy';

export function App() {
  const path = usePath();
  const session = useSyncExternalStore(watchSession, currentSession);
  const [state, setState] = useState<'opening' | 'open' | 'failed'>('opening');

  const [problem, setProblem] = useState('');
  /** The page asked for before logging in. */
  const [wanted, setWanted] = useState('/');

  const open = useCallback(() => {
    openSession().then(
      (found) => {
        const { pathname } = window.location;
        if (!found && !SIGNED_OUT.has(pathname) && pathname !== PRIVACY) setWanted(pathname);
        setState('open');
      },
      (err: unknown) => {
        setProblem(err instanceof CallError ? err.message : strings.unexpected);
        setState('failed');
      },
    );
  }, []);
  useEffect(open, [open]);

  const isPublic = path === PRIVACY;
  const SignedOutPage = SIGNED_OUT.get(path);
  const target = isPublic ? path : session ? (SignedOutPage ? wanted : path) : SignedOutPage ? path : '/login';
  useEffect(() => {
    if (state === 'open') go(target, 'replace');
  }, [state, target]);

  useEffect(() => {
    // Only for the first log-in: the next person may be someone else.
    if (session && target === wanted) setWanted('/');
  }, [session, target, wanted]);

  if (isPublic) return <Privacy />;
  if (state === 'opening') return <Loading />;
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
  if (!session) {
    return SignedOutPage ? (
      <Welcome>
        <SignedOutPage />
      </Welcome>
    ) : null;
  }
  // A new key: nothing of one person is left when another logs in.
  return <SignedIn key={session.user.id} path={target} user={session.user} />;
}

function SignedIn({ path, user }: { path: string; user: User }) {
  const mine = useBoardList(path);
  useEffect(() => {
    link.start();
    const unwatch = link.onPerson(() => void readUser(user.id));
    return () => {
      unwatch();
      link.stop();
    };
  }, [user.id]);
  return (
    <div className="shell">
      <SidePanel {...{ path, user }} boards={mine.boards ?? []} />
      <SignedInPage {...{ path, user, mine }} />
    </div>
  );
}

function SignedInPage({ path, user, mine }: { path: string; user: User; mine: MyBoards }) {
  if (path === '/') return <Boards {...mine} />;
  if (path === '/account') return <Account user={user} />;
  const [, boardId, cardId = null] = /^\/b\/([\w-]{36})(?:\/c\/([\w-]{36}))?$/.exec(path) ?? [];
  // A new key: nothing of one board is left when another opens.
  return boardId ? <BoardPage key={boardId} id={boardId} cardId={cardId} userId={user.id} mine={mine} /> : <NoPage />;
}

function NoPage() {
  return (
    <Page title={strings.noPage}>
      <Link to="/">{strings.home}</Link>
    </Page>
  );
}
