import { useCallback, useEffect, useRef, useState } from 'react';
import type { BoardList, BoardSummary } from '../../shared/src/api.ts';
import { call } from './api.ts';
import { CallError } from './call-error.ts';
import { link } from './live-link.ts';
import { strings } from './strings.ts';

export interface MyBoards {
  /** Null until they were read once. After a failed read the last ones stay. */
  boards: BoardSummary[] | null;
  problem: string;
  load: () => void;
  /** An open board tells its title, which may have changed. */
  named: (id: string, title: string) => void;
}

/** The person's boards, for the side panel and the Boards page. Read again on each page. */
export function useBoardList(path: string): MyBoards {
  const [boards, setBoards] = useState<BoardSummary[] | null>(null);
  const [problem, setProblem] = useState('');
  const latest = useRef(0);

  const load = useCallback(() => {
    const mine = ++latest.current;
    call<BoardList>('GET', 'boards').then(
      (answer) => {
        if (mine !== latest.current) return;
        setProblem('');
        setBoards(answer.boards);
      },
      (err: unknown) => {
        if (mine === latest.current) setProblem(err instanceof CallError ? err.message : strings.unexpected);
      },
    );
  }, []);
  useEffect(load, [load, path]);
  useEffect(() => link.onPerson(load), [load]);

  const named = useCallback((id: string, title: string) => {
    setBoards((now) => now && now.map((b) => (b.id === id && b.title !== title ? { ...b, title } : b)));
  }, []);
  return { boards, problem, load, named };
}
