import { useEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Icon } from './icons.tsx';
import { strings } from './strings.ts';

interface DialogProps {
  title: string;
  /** For what has a second column. */
  wide?: boolean;
  /** The id of what is read out after the title. */
  describedBy?: string;
  onClose: () => void;
  /** Gets a way to close it, to call before the page behind it changes: the focus goes back then. */
  children: (close: () => void) => ReactNode;
}

/** The browser's own modal dialog: it holds the focus, closes on Esc and gives the focus back. */
export function Dialog({ title, wide = false, describedBy, onClose, children }: DialogProps) {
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
      aria-describedby={describedBy}
      className={wide ? 'wide' : undefined}
      onClose={() => {
        // The event comes later; by then development mode may have opened it again.
        if (!dialog.current?.open) onClose();
      }}
    >
      <div className="dialog-head">
        <h2 id={id} ref={heading} tabIndex={-1}>
          {title}
        </h2>
        <button type="button" className="quiet icon" aria-label={strings.close} onClick={close}>
          <Icon name="close" />
        </button>
      </div>
      {children(close)}
    </dialog>
  );
}

interface DeleteButtonProps {
  label: string;
  /** What it is called, when several have the same label. */
  name?: string;
  question: string;
  confirm?: string;
  onDelete: () => void;
}

/** A button that asks before it deletes, and names what goes. */
export function DeleteButton({ label, name, question, confirm = strings.delete, onDelete }: DeleteButtonProps) {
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
        aria-label={name}
        onClick={() => {
          ask(true);
        }}
      >
        {label}
      </button>
    );
  }
  return (
    <div role="group" aria-label={name ?? label} className="asking">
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
          {confirm}
        </button>
      </div>
    </div>
  );
}

interface ConfirmProps {
  title: string;
  question: string;
  confirm?: string;
  danger?: boolean;
  onDelete: () => void;
  onClose: () => void;
}

/** Asks before something that can't be undone. */
export function ConfirmDialog(props: ConfirmProps) {
  const { title, question, confirm = strings.delete, danger = true, onDelete, onClose } = props;
  const id = useId();
  return (
    <Dialog title={title} describedBy={id} onClose={onClose}>
      {(close) => (
        <>
          <p id={id}>{question}</p>
          <div className="row end">
            <button type="button" className="outline" onClick={close}>
              {strings.cancel}
            </button>
            <button
              type="button"
              className={danger ? 'danger' : undefined}
              onClick={() => {
                close();
                onDelete();
              }}
            >
              {confirm}
            </button>
          </div>
        </>
      )}
    </Dialog>
  );
}
