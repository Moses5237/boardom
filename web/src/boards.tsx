import { useCallback, useEffect, useRef, useState } from 'react';
import type { BoardList, BoardSummary } from '../../shared/src/api.ts';
import { LIMITS } from '../../shared/src/limits.ts';
import { call } from './api.ts';
import { CallError } from './call-error.ts';
import { Field, Form, Link, Page } from './form.tsx';
import { go } from './navigation.ts';
import { strings } from './strings.ts';

export function Boards() {
  const [boards, setBoards] = useState<BoardSummary[] | null>(null);
  const [problem, setProblem] = useState('');
  // The same title sent again after a lost answer keeps its id, so it makes no second board.
  const tried = useRef({ id: '', title: '' });

  const load = useCallback(() => {
    call<BoardList>('GET', 'boards').then(
      (answer) => {
        setProblem('');
        setBoards(answer.boards);
      },
      (err: unknown) => {
        setProblem(err instanceof CallError ? err.message : strings.unexpected);
      },
    );
  }, []);
  useEffect(load, [load]);

  return (
    <Page title={strings.boards}>
      {problem && (
        <>
          <p role="alert" className="problem">
            {problem}
          </p>
          <button type="button" onClick={load}>
            {strings.tryAgain}
          </button>
        </>
      )}
      {!boards && !problem && <p role="status">{strings.loading}</p>}
      {boards?.length === 0 && <p>{strings.noBoards}</p>}
      {boards && boards.length > 0 && (
        <ul className="boards">
          {boards.map((b) => (
            <li key={b.id}>
              <Link to={`/b/${b.id}`}>{b.title}</Link>
            </li>
          ))}
        </ul>
      )}
      {boards && (
        <>
          <h2>{strings.newBoard}</h2>
          <Form
            submit={strings.addBoard}
            onSubmit={async (field) => {
              const title = field('title');
              if (tried.current.title !== title) tried.current = { id: crypto.randomUUID(), title };
              const made = await call<BoardSummary>('POST', 'boards', tried.current);
              go(`/b/${made.id}`);
            }}
          >
            <Field label={strings.title} name="title" autoComplete="off" maxLength={LIMITS.title} />
          </Form>
        </>
      )}
    </Page>
  );
}
