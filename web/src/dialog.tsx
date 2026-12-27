import { useEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { strings } from './strings.ts';

/** The browser's own modal dialog: it holds the focus, closes on Esc and gives the focus back. */
export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  return (
    <dialog ref={dialog} aria-labelledby={id} onClose={onClose}>
      <h2 id={id}>{title}</h2>
      {children}
      <button type="button" className="quiet" onClick={() => dialog.current?.close()}>
        {strings.close}
      </button>
    </dialog>
  );
}

/** A button that asks before it deletes, and names what goes. */
export function DeleteButton({ label, question, onDelete }: { label: string; question: string; onDelete: () => void }) {
  const [asking, setAsking] = useState(false);
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (asking) cancel.current?.focus();
  }, [asking]);
  if (!asking) {
    return (
      <button
        type="button"
        className="quiet danger"
        onClick={() => {
          setAsking(true);
        }}
      >
        {label}
      </button>
    );
  }
  return (
    <div role="group" aria-label={label}>
      <p role="alert">{question}</p>
      <div className="row">
        <button
          type="button"
          ref={cancel}
          className="quiet"
          onClick={() => {
            setAsking(false);
          }}
        >
          {strings.cancel}
        </button>
        <button type="button" className="danger" onClick={onDelete}>
          {strings.delete}
        </button>
      </div>
    </div>
  );
}
