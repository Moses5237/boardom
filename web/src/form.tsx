import { useEffect, useId, useRef, useState } from 'react';
import type { ComponentProps, MouseEvent, ReactNode, SubmitEvent } from 'react';
import { LIMITS } from '../../shared/src/limits.ts';
import { CallError } from './call-error.ts';
import { go } from './navigation.ts';
import { strings } from './strings.ts';

type FieldProps = ComponentProps<'input'> & { label: string; name: string; hint?: string };

export function Field({ label, hint, ...input }: FieldProps) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input id={id} required aria-describedby={hint && `${id}-hint`} {...input} />
      {hint && (
        <p id={`${id}-hint`} className="hint">
          {hint}
        </p>
      )}
    </div>
  );
}

export function EmailField() {
  return (
    <Field
      label={strings.email}
      name="email"
      type="email"
      autoComplete="username"
      autoCapitalize="none"
      spellCheck={false}
      maxLength={LIMITS.email}
    />
  );
}

interface PasswordProps {
  label: string;
  name: string;
  /** The label of the box that shows it: a page may have two. */
  show: string;
  isNew?: boolean;
}

/** A password that exists already, or a new one with its rule shown. No maxLength: the browser would
 *  cut a pasted one without a word. */
export function PasswordField({ label, name, show, isNew = false }: PasswordProps) {
  const [shown, setShown] = useState(false);
  return (
    <>
      <Field
        label={label}
        name={name}
        type={shown ? 'text' : 'password'}
        autoComplete={isNew ? 'new-password' : 'current-password'}
        autoCapitalize="none"
        spellCheck={false}
        {...(isNew && { minLength: LIMITS.passwordMin, hint: strings.passwordHint })}
      />
      <label className="check">
        <input
          type="checkbox"
          checked={shown}
          onChange={(e) => {
            setShown(e.target.checked);
          }}
        />
        {show}
      </label>
    </>
  );
}

export function CodeField({ digits }: { digits: boolean }) {
  return (
    <Field
      label={strings.code}
      name="code"
      hint={digits ? strings.signupCodeHint : strings.resetCodeHint}
      inputMode={digits ? 'numeric' : 'text'}
      autoComplete="one-time-code"
      autoCapitalize="characters"
      spellCheck={false}
      maxLength={20}
    />
  );
}

interface FormProps {
  submit: string;
  /** Nothing to send yet, so no button. */
  idle?: boolean;
  /** What it does cannot be undone. */
  danger?: boolean;
  /** Gets the fields by name. What it throws is shown above the button; after a success they are emptied. */
  onSubmit: (field: (name: string) => string) => Promise<void>;
  children: ReactNode;
}

export function Form({ submit, idle = false, danger = false, onSubmit, children }: FormProps) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const sending = useRef(false);

  async function send(e: SubmitEvent<HTMLFormElement>): Promise<void> {
    e.preventDefault();
    // A second press can come before the button is drawn as disabled.
    if (sending.current) return;
    sending.current = true;
    const form = e.currentTarget;
    const data = new FormData(form);
    setBusy(true);
    setProblem('');
    try {
      await onSubmit((name) => {
        const value = data.get(name);
        return typeof value === 'string' ? value : '';
      });
      form.reset();
    } catch (err) {
      setProblem(err instanceof CallError ? err.message : strings.unexpected);
      // Back to what may need correcting. The message is read out by itself.
      form.querySelector('input')?.focus();
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(e) => void send(e)}>
      {children}
      <p role="alert" className="problem">
        {problem}
      </p>
      {/* Not `disabled`, which would take the focus away from it. */}
      {!idle && (
        <button type="submit" className={danger ? 'danger' : undefined} aria-disabled={busy}>
          {submit}
        </button>
      )}
    </form>
  );
}

interface LinkProps {
  to: string;
  className?: string;
  /** What it is called, when it doesn't show it. */
  label?: string;
  /** `page` when it leads to where the person is. */
  current?: 'page' | undefined;
  /** Before it goes there. */
  onFollow?: () => void;
  children: ReactNode;
}

export function Link({ to, className, label, current, onFollow, children }: LinkProps) {
  function follow(e: MouseEvent): void {
    // Opening in a new tab stays the browser's job.
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    onFollow?.();
    go(to);
  }
  return (
    <a href={to} className={className} aria-label={label} aria-current={current} onClick={follow}>
      {children}
    </a>
  );
}

interface PageProps {
  title: string;
  /** How it is laid out: a narrow page of text and forms unless said otherwise. */
  className?: string;
  /** Above the title: the way here. */
  above?: ReactNode;
  /** Beside the title. */
  tools?: ReactNode;
  children?: ReactNode;
}

/** A page's heading. It names the tab, and takes the focus so a screen reader says where it is. */
export function Page({ title, className = 'panel', above, tools, children }: PageProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    document.title = title === strings.appName ? title : `${title} · ${strings.appName}`;
    heading.current?.focus();
  }, [title]);
  return (
    <main className={className}>
      {above}
      <div className="page-head">
        <h1 ref={heading} tabIndex={-1}>
          {title}
        </h1>
        {tools}
      </div>
      {children}
    </main>
  );
}
