import { useCallback, useEffect, useRef, useState } from 'react';
import type { NoticeList } from '../../shared/src/api.ts';
import { call } from './api.ts';
import { CallError } from './call-error.ts';
import { timeText } from './days.ts';
import { Dialog } from './dialog.tsx';
import { Link } from './form.tsx';
import { Icon } from './icons.tsx';
import { link } from './live-link.ts';
import { strings } from './strings.ts';

type Notices = NoticeList['notices'];

/** How often it looks for new ones while the page is on screen, in case they are not told. */
const EVERY_MS = 60_000;

/** What others did that concerns this person. The number says how many are new. */
export function Bell({ path }: { path: string }) {
  const [notices, setNotices] = useState<Notices | null>(null);
  const [problem, setProblem] = useState('');
  const [open, setOpen] = useState(false);
  /** Those that were new when it was opened: they stay marked until it closes. */
  const [fresh, setFresh] = useState<ReadonlySet<string>>(new Set());
  const reads = useRef(0);

  const load = useCallback(async (): Promise<Notices | null> => {
    const mine = ++reads.current;
    try {
      const { notices: found } = await call<NoticeList>('GET', 'notifications');
      if (mine !== reads.current) return null;
      setProblem('');
      setNotices(found);
      return found;
    } catch (err) {
      if (mine === reads.current) setProblem(err instanceof CallError ? err.message : strings.unexpected);
      return null;
    }
  }, []);

  useEffect(() => {
    if (open) return;
    const look = () => {
      if (document.visibilityState === 'visible') void load();
    };
    look();
    const timer = setInterval(look, EVERY_MS);
    document.addEventListener('visibilitychange', look);
    const forget = link.onPerson(look);
    return () => {
      forget();
      clearInterval(timer);
      document.removeEventListener('visibilitychange', look);
    };
  }, [load, path, open]);

  /** Reads them again, and only then says which were seen. */
  async function show(): Promise<void> {
    const found = await load();
    const newest = found?.[0];
    if (!newest || !found.some((n) => !n.read)) return;
    setFresh(new Set(found.filter((n) => !n.read).map((n) => n.id)));
    try {
      await call('POST', 'notifications/read', { upTo: newest.at });
      setNotices((now) => now && now.map((n) => ({ ...n, read: true })));
    } catch {
      // They stay new, and are marked as seen the next time.
    }
  }

  const count = notices?.filter((n) => !n.read).length ?? 0;
  return (
    <>
      <button
        type="button"
        className="quiet bell"
        onClick={() => {
          setFresh(new Set());
          setOpen(true);
          void show();
        }}
      >
        <Icon name="bell" /> <span className="bell-name">{strings.notices}</span>
        {count > 0 && (
          <>
            <span className="bell-count" aria-hidden="true">
              {count}
            </span>
            <span className="unseen">{strings.newNotices(count)}</span>
          </>
        )}
      </button>
      {open && (
        <Dialog
          title={strings.notices}
          onClose={() => {
            setOpen(false);
          }}
        >
          {(close) => (
            <>
              <p role="alert" className="problem">
                {problem}
              </p>
              {!notices && !problem && <p role="status">{strings.loading}</p>}
              {problem && (
                <button
                  type="button"
                  className="outline"
                  onClick={(e) => {
                    // The button goes once they are read.
                    e.currentTarget.closest('dialog')?.querySelector('h2')?.focus();
                    void show();
                  }}
                >
                  {strings.tryAgain}
                </button>
              )}
              {notices?.length === 0 && <p className="empty">{strings.noNotices}</p>}
              <ul className="rows notices">
                {notices?.map((n) => (
                  <li key={n.id}>
                    <NoticeLine notice={n} close={close} />
                    <span className="hint">
                      {fresh.has(n.id) && <strong className="tag">{strings.isNew}</strong>}{' '}
                      <time dateTime={new Date(n.at).toISOString()}>{timeText(n.at)}</time>
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </Dialog>
      )}
    </>
  );
}

function NoticeLine({ notice, close }: { notice: Notices[number]; close: () => void }) {
  const { kind, by, about, boardId, cardId } = notice;
  const text = strings.noticeText[kind](by ?? strings.someone, about);
  // They can't open that board any more.
  if (kind === 'removed') return <span>{text}</span>;
  return (
    <Link to={cardId ? `/b/${boardId}/c/${cardId}` : `/b/${boardId}`} onFollow={close}>
      {text}
    </Link>
  );
}
