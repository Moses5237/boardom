import type { ReactNode } from 'react';
import { Logo } from './icons.tsx';
import { strings } from './strings.ts';

/** The pages before logging in: the form, beside a picture of a board. */
export function Welcome({ children }: { children: ReactNode }) {
  return (
    <div className="welcome">
      <div className="welcome-form">
        <Logo>{strings.appName}</Logo>
        {children}
      </div>
      <div className="welcome-art" aria-hidden="true">
        {strings.picture.map(({ list, cards }) => (
          <div key={list} className="art-list">
            <b>{list}</b>
            {cards.map(({ title, colour, status, done }) => (
              <div key={title} className="art-card">
                <i className={`chip ${colour}`} />
                <span>{title}</span>
                <em className={`status-${status}`}>
                  {strings.status[status]} {done}
                </em>
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
