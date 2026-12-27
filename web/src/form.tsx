import { useEffect, useId, useRef, useState } from 'react';
import type { ComponentProps, MouseEvent, ReactNode, SubmitEvent } from 'react';
import { LIMITS } from '../../shared/src/limits.ts';
import { CallError } from './api.ts';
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

/** A password that exists already, or a new one with its rule shown. */
export function PasswordField({ label, name, isNew = false }: { label: string; name: string; isNew?: boolean }) {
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
        maxLength={LIMITS.passwordMax}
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
        {strings.showPassword}
      </label>
    </>
  );
}

export function CodeField() {
  return (
    <Field
      label={strings.code}
      name="code"
      hint={strings.codeHint}
      inputMode="numeric"
      autoComplete="one-time-code"
      pattern="[0-9]{6}"
      maxLength={6}
    />
  );
}

interface FormProps {
  submit: string;
  /** Gets the fields by name. What it throws is shown above the button. */
  onSubmit: (field: (name: string) => string) => Promise<void>;
  children: ReactNode;
}

export function Form({ submit, onSubmit, children }: FormProps) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const sending = useRef(false);

  async function send(e: SubmitEvent<HTMLFormElement>): Promise<void> {
    e.preventDefault();
    // A second press can come before the button is drawn as disabled.
    if (sending.current) return;
    sending.current = true;
    const data = new FormData(e.currentTarget);
    setBusy(true);
    setProblem('');
    try {
      await onSubmit((name) => {
        const value = data.get(name);
        return typeof value === 'string' ? value : '';
      });
    } catch (err) {
      setProblem(err instanceof CallError ? err.message : strings.unexpected);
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
      <button type="submit" disabled={busy} aria-busy={busy}>
        {submit}
      </button>
    </form>
  );
}

export function Link({ to, children }: { to: string; children: ReactNode }) {
  function follow(e: MouseEvent): void {
    // Opening in a new tab stays the browser's job.
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    go(to);
  }
  return (
    <a href={to} onClick={follow}>
      {children}
    </a>
  );
}

/** A page's heading. It names the tab, and takes the focus so a screen reader says where it is. */
export function Page({ title, children }: { title: string; children?: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    document.title = title === strings.appName ? title : `${title} · ${strings.appName}`;
    heading.current?.focus();
  }, [title]);
  return (
    <main>
      <h1 ref={heading} tabIndex={-1}>
        {title}
      </h1>
      {children}
    </main>
  );
}
