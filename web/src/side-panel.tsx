import type { BoardSummary, User } from '../../shared/src/api.ts';
import { Bell } from './bell.tsx';
import { Link } from './form.tsx';
import { Icon, Logo } from './icons.tsx';
import { initials } from './initials.ts';
import { strings } from './strings.ts';
import { tintOf } from './tint.ts';

interface SidePanelProps {
  path: string;
  user: User;
  boards: BoardSummary[];
}

/** The way around: the person's boards and their account. On a phone it is a bar with the logo and the account. */
export function SidePanel({ path, user, boards }: SidePanelProps) {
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
          <Link key={b.id} to={`/b/${b.id}`} current={path.startsWith(`/b/${b.id}`) ? 'page' : undefined}>
            <i className={`swatch ${tintOf(b.id)}`} /> <span>{b.title}</span>
          </Link>
        ))}
      </nav>
      <Bell path={path} />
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
