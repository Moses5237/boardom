import { useEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { strings } from './strings.ts';

interface DialogProps {
  title: string;
  onClose: () => void;
  /** Gets a way to close it, to call before the page behind it changes: the focus goes back then. */
  children: (close: () => void) => ReactNode;
}

/** The browser's own modal dialog: it holds the focus, closes on Esc and gives the focus back. */
export function Dialog({ title, onClose, children }: DialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const id = useId();
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    // Not the first field: on a phone that would cover the rest with the keyboard.
    heading.current?.focus();
    return () => element?.close();
  }, []);
  const close = () => dialog.current?.close();
  return (
    <dialog
      ref={dialog}
      aria-labelledby={id}
      onClose={() => {
        // The event comes later; by then development mode may have opened it again.
        if (!dialog.current?.open) onClose();
      }}
    >
      <h2 id={id} ref={heading} tabIndex={-1}>
        {title}
      </h2>
      {children(close)}
      <button type="button" className="quiet" onClick={close}>
        {strings.close}
      </button>
    </dialog>
  );
}

/** A button that asks before it deletes, and names what goes. */
export function DeleteButton({ label, question, onDelete }: { label: string; question: string; onDelete: () => void }) {
  const [asking, setAsking] = useState(false);
  const cancel = useRef<HTMLButtonElement>(null);
  const first = useRef<HTMLButtonElement>(null);
  function ask(now: boolean): void {
    setAsking(now);
    // Each takes the place of the button just pressed, which had the focus.
    requestAnimationFrame(() => (now ? cancel : first).current?.focus());
  }
  if (!asking) {
    return (
      <button
        type="button"
        ref={first}
        className="quiet danger"
        onClick={() => {
          ask(true);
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
            ask(false);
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
