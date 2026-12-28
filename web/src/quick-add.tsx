import { useEffect, useRef, useState } from 'react';
import type { SubmitEvent } from 'react';
import { LIMITS } from '../../shared/src/limits.ts';

interface QuickAddProps {
  label: string;
  button: string;
  focusKey: string;
  onAdd: (title: string) => Promise<boolean>;
  /** Told what was typed when this goes. */
  onLost?: (typed: string) => void;
}

/** A title and Enter. A title that is turned down comes back, unless the next one is being typed. */
export function QuickAdd({ label, button, focusKey, onAdd, onLost }: QuickAddProps) {
  const [title, setTitle] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const last = useRef({ title, onLost });
  useEffect(() => {
    last.current = { title, onLost };
  });
  useEffect(
    () => () => {
      const typed = last.current.title.trim();
      if (typed) last.current.onLost?.(typed);
    },
    [],
  );
  function submit(e: SubmitEvent): void {
    e.preventDefault();
    const wanted = title.trim();
    if (!wanted) return;
    setTitle('');
    // The button goes with the text, and the next title is typed here.
    input.current?.focus();
    void onAdd(wanted).then((ok) => {
      if (!ok) setTitle((now) => now || wanted);
    });
  }
  return (
    <form className="quick-add" onSubmit={submit}>
      <input
        ref={input}
        aria-label={label}
        placeholder={button}
        data-focus={focusKey}
        autoComplete="off"
        maxLength={LIMITS.title}
        value={title}
        onChange={(e) => {
          setTitle(e.target.value);
        }}
      />
      <button type="submit">{button}</button>
    </form>
  );
}
