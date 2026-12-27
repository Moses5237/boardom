import { useCallback, useEffect, useState } from 'react';
import type { BoardList, BoardSummary } from '../../shared/src/api.ts';
import { LIMITS } from '../../shared/src/limits.ts';
import { call, CallError } from './api.ts';
import { Field, Form, Link, Page } from './form.tsx';
import { go } from './navigation.ts';
import { strings } from './strings.ts';

export function Boards() {
  const [boards, setBoards] = useState<BoardSummary[] | null>(null);
  const [problem, setProblem] = useState('');
  // Kept until the board is made, so sending it again after a lost answer makes no second one.
  const [newId] = useState(() => crypto.randomUUID());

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
              const made = await call<BoardSummary>('POST', 'boards', { id: newId, title: field('title') });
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
