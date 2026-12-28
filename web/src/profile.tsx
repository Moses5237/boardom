import { useRef, useState } from 'react';
import type { AboutRequest, PictureSaved, User } from '../../shared/src/api.ts';
import { LIMITS } from '../../shared/src/limits.ts';
import { call, changeUser, readUser } from './api.ts';
import { CallError } from './call-error.ts';
import { Face } from './face.tsx';
import { Field, Form } from './form.tsx';
import { squareJpeg } from './picture.ts';
import { strings } from './strings.ts';

/** A person's own picture and status. */
export function Profile({ user }: { user: User }) {
  const file = useRef<HTMLInputElement>(null);
  const change = useRef<HTMLButtonElement>(null);
  const remove = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [note, setNote] = useState('');
  const [saved, setSaved] = useState(false);
  /** What is in the field, until it is saved. */
  const [typed, setTyped] = useState<string | null>(null);
  const about = typed ?? user.about;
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
      // The button that was pressed goes. Unless they went on elsewhere meanwhile.
      if (picture === null && document.activeElement === remove.current) change.current?.focus();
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
            ref={remove}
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
      <Form
        submit={strings.save}
        onSubmit={async () => {
          setSaved(false);
          const wanted: AboutRequest = { about: about.trim() };
          await send('PUT', 'account/about', wanted).catch((err: unknown) => {
            look(err);
            throw err;
          });
          changeUser(user.id, wanted);
          // Unless they typed on meanwhile.
          setTyped((now) => (now === typed ? null : now));
          setSaved(true);
        }}
      >
        <Field
          label={strings.statusTitle}
          name="about"
          required={false}
          value={about}
          autoComplete="off"
          maxLength={LIMITS.about}
          hint={strings.aboutHint}
          onChange={(e) => {
            setTyped(e.target.value);
          }}
        />
      </Form>
      <p role="status" className="hint">
        {saved && strings.statusSaved}
      </p>
    </section>
  );
}
