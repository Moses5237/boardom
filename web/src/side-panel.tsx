import { useEffect, useState } from 'react';
import type { BoardList, BoardSummary, User } from '../../shared/src/api.ts';
import { call } from './api.ts';
import { Link } from './form.tsx';
import { Icon, Logo, tintOf } from './icons.tsx';
import { initials } from './initials.ts';
import { strings } from './strings.ts';

/** The way around: the person's boards and their account. On a phone it is a bar with the logo and the account. */
export function SidePanel({ path, user }: { path: string; user: User }) {
  const [boards, setBoards] = useState<BoardSummary[]>([]);
  useEffect(() => {
    // Read again on each page. When that fails the last ones stay: the page itself says what is wrong.
    call<BoardList>('GET', 'boards').then(
      (answer) => {
        setBoards(answer.boards);
      },
      () => undefined,
    );
  }, [path]);
  const here = (to: string) => (path === to ? 'page' : undefined);
  return (
    <header>
      <Link to="/" className="home">
        <Logo>{strings.appName}</Logo>
      </Link>
      <nav aria-label={strings.boards}>
        <Link to="/" current={here('/')}>
          <Icon name="boards" /> {strings.allBoards}
        </Link>
        {boards.map((b) => (
          <Link key={b.id} to={`/b/${b.id}`} current={here(`/b/${b.id}`)}>
            <i className={`swatch ${tintOf(b.id)}`} /> <span>{b.title}</span>
          </Link>
        ))}
      </nav>
      <Link to="/account" className="me" current={here('/account')}>
        <span className="avatar" aria-hidden="true">
          {initials(user.name)}
        </span>
        <span className="me-name">
          <span className="unseen">{strings.account}: </span>
          {user.name}
        </span>
      </Link>
    </header>
  );
}
