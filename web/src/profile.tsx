import { useId, useRef, useState } from 'react';
import { PRESENCES } from '../../shared/src/api.ts';
import type { PictureSaved, Presence, PresenceRequest, User } from '../../shared/src/api.ts';
import { call, changeUser, readUser } from './api.ts';
import { CallError } from './call-error.ts';
import { Face } from './face.tsx';
import { useKeepFocus } from './focus.ts';
import { squareJpeg } from './picture.ts';
import { strings } from './strings.ts';

/** A person's own picture and status. */
export function Profile({ user }: { user: User }) {
  const file = useRef<HTMLInputElement>(null);
  const change = useRef<HTMLButtonElement>(null);
  // The remove button goes: here, in another tab, or once a lost answer is made good.
  useKeepFocus((was) => (was.matches('[data-remove]') ? change.current : null));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [note, setNote] = useState('');
  /** With this person's name on it: someone else may log in on another tab while a picture is made small. */
  const send = <T,>(method: 'PUT' | 'DELETE', path: string, body?: object) => call<T>(method, path, body, user.id);
  /** The answer may have been lost, and the change made. */
  const look = (err: unknown) => {
    if (err instanceof CallError && err.code === 'offline') void readUser(user.id);
  };

  async function attempt(act: () => Promise<string | null>, done: string): Promise<void> {
    if (busy) return;
    setBusy(true);
    setProblem('');
    setNote('');
    try {
      const picture = await act();
      changeUser(user.id, { picture });
      setNote(done);
    } catch (err) {
      look(err);
      setProblem(err instanceof CallError ? err.message : strings.unexpected);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="box">
      <div className="person">
        <Face {...user} plain />
        <p>{strings.signedInAs(user.name, user.email)}</p>
      </div>
      <input
        ref={file}
        type="file"
        hidden
        // Named, so that an iPhone turns its own kind into a JPEG.
        accept="image/jpeg,image/png,image/webp,image/gif"
        onChange={(e) => {
          const [picked] = e.target.files ?? [];
          // The same file can be picked again after a problem.
          e.target.value = '';
          if (!picked) return;
          void attempt(
            async () => (await send<PictureSaved>('PUT', 'account/picture', await squareJpeg(picked))).picture,
            strings.pictureSaved,
          );
        }}
      />
      <div className="row">
        <button
          ref={change}
          type="button"
          className="outline"
          aria-disabled={busy}
          onClick={() => {
            if (!busy) file.current?.click();
          }}
        >
          {user.picture ? strings.changePicture : strings.addPicture}
        </button>
        {user.picture && (
          <button
            data-remove
            type="button"
            className="quiet"
            aria-disabled={busy}
            onClick={() => {
              void attempt(async () => {
                await send('DELETE', 'account/picture');
                return null;
              }, strings.pictureRemoved);
            }}
          >
            {strings.removePicture}
          </button>
        )}
      </div>
      <p role="alert" className="problem">
        {problem}
      </p>
      <p role="status" className="hint">
        {note}
      </p>
      <PresencePicker user={user} />
    </section>
  );
}

/** Statuses on their way to the server, also when the page they were picked on has gone. */
let unsaved = 0;
window.addEventListener('beforeunload', (e) => {
  if (unsaved) e.preventDefault();
});

/** Saved as soon as it is picked. */
function PresencePicker({ user }: { user: User }) {
  /** What was picked, until the server has it. */
  const [picked, setPicked] = useState<Presence | null>(null);
  const [problem, setProblem] = useState('');
  const [saved, setSaved] = useState(false);
  /** One after the other, so that the last one picked is the last one saved. */
  const last = useRef<Promise<void>>(Promise.resolve());
  /** Counts them. Arrow keys pick each one they pass: those still waiting when there is a newer one are not sent. */
  const picks = useRef(0);
  const id = useId();

  async function save(wanted: PresenceRequest, mine: number): Promise<void> {
    if (mine !== picks.current) return;
    let why = '';
    try {
      await call('PUT', 'account/presence', wanted, user.id);
      changeUser(user.id, wanted);
    } catch (err) {
      why = err instanceof CallError ? err.message : strings.unexpected;
      // The answer may have been lost, and the change made.
      if (err instanceof CallError && err.code === 'offline') {
        const now = await readUser(user.id);
        if (now?.presence === wanted.presence) why = '';
      }
    }
    if (mine !== picks.current) return;
    setProblem(why);
    setSaved(!why);
    setPicked(null);
  }

  return (
    <div className="field">
      <label htmlFor={id}>{strings.statusTitle}</label>
      <select
        id={id}
        aria-describedby={`${id}-hint`}
        value={picked ?? user.presence}
        onChange={(e) => {
          const presence = PRESENCES.find((p) => p === e.target.value);
          if (!presence) return;
          setPicked(presence);
          setSaved(false);
          setProblem('');
          const mine = ++picks.current;
          unsaved++;
          last.current = last.current
            .then(() => save({ presence }, mine))
            .finally(() => {
              unsaved--;
            });
        }}
      >
        {PRESENCES.map((p) => (
          <option key={p} value={p}>
            {strings.presences[p]}
          </option>
        ))}
      </select>
      <p id={`${id}-hint`} className="hint">
        {strings.presenceHint}
      </p>
      <p role="alert" className="problem">
        {problem}
      </p>
      <p role="status" className="hint">
        {saved && strings.statusSaved}
      </p>
    </div>
  );
}
