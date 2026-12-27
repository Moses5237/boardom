import { useCallback, useEffect, useState } from 'react';
import type { News } from './board-actions.ts';
import { strings } from './strings.ts';

const SHOWN_MS = 10_000;

/** What was just done, with Undo. It stays while the pointer or the focus is on it, and Ctrl+Z works until
 *  the next change, also after it has gone. */
export function NewsBar({ news }: { news: News | null }) {
  const [held, setHeld] = useState(false);
  const [seen, setSeen] = useState<News | null>(null);
  const [used, setUsed] = useState<News | null>(null);
  const way = news === used ? undefined : news?.undo;
  const undo = useCallback(() => {
    setUsed(news);
    way?.run();
  }, [news, way]);
  const shown = news !== null && seen !== news;

  useEffect(() => {
    if (!news || held) return undefined;
    const timer = setTimeout(() => {
      setSeen(news);
    }, SHOWN_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [news, held]);

  useEffect(() => {
    if (!way) return undefined;
    const press = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'z' || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return;
      // In a text field it undoes typing.
      if (e.target instanceof HTMLInputElement || document.querySelector('dialog[open]')) return;
      e.preventDefault();
      undo();
    };
    window.addEventListener('keydown', press);
    return () => {
      window.removeEventListener('keydown', press);
    };
  }, [way, undo]);

  const hold = () => {
    setHeld(true);
  };
  const release = () => {
    setHeld(false);
  };
  return (
    <div role="status" className="news" onPointerEnter={hold} onPointerLeave={release} onFocus={hold} onBlur={release}>
      {shown && (
        <>
          <p>{news.text}</p>
          {way && (
            <button
              type="button"
              className="quiet"
              title="Ctrl+Z"
              aria-keyshortcuts="Control+Z"
              onClick={() => {
                release();
                undo();
              }}
            >
              {strings.undo}
            </button>
          )}
        </>
      )}
    </div>
  );
}
