import { useRef, useState } from 'react';
import type { AboutRequest, PictureSaved, User } from '../../shared/src/api.ts';
import { LIMITS } from '../../shared/src/limits.ts';
import { call, changeUser } from './api.ts';
import { CallError } from './call-error.ts';
import { Face } from './face.tsx';
import { Field, Form } from './form.tsx';
import { squareJpeg } from './picture.ts';
import { strings } from './strings.ts';

/** A person's own picture and status. */
export function Profile({ user }: { user: User }) {
  const file = useRef<HTMLInputElement>(null);
  const change = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [note, setNote] = useState('');
  const [about, setAbout] = useState(user.about);

  async function attempt(act: () => Promise<string | null>, done: string): Promise<void> {
    if (busy) return;
    setBusy(true);
    setProblem('');
    setNote('');
    try {
      changeUser(user.id, { picture: await act() });
      setNote(done);
    } catch (err) {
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
            async () => (await call<PictureSaved>('PUT', 'account/picture', await squareJpeg(picked))).picture,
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
          onClick={() => file.current?.click()}
        >
          {user.picture ? strings.changePicture : strings.addPicture}
        </button>
        {user.picture && (
          <button
            type="button"
            className="quiet"
            aria-disabled={busy}
            onClick={() => {
              void attempt(async () => {
                await call('DELETE', 'account/picture');
                // This button goes.
                change.current?.focus();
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
      <Form
        submit={strings.save}
        onSubmit={async () => {
          setNote('');
          const wanted: AboutRequest = { about: about.trim() };
          await call('PUT', 'account/about', wanted);
          changeUser(user.id, wanted);
          setNote(strings.statusSaved);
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
            setAbout(e.target.value);
          }}
        />
      </Form>
      <p role="status" className="hint">
        {note}
      </p>
    </section>
  );
}
