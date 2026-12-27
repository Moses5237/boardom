import { useState } from 'react';
import type { SubmitEvent } from 'react';
import { LIMITS } from '../../shared/src/limits.ts';

interface QuickAddProps {
  label: string;
  button: string;
  focusKey: string;
  onAdd: (title: string) => Promise<boolean>;
}

/** A title and Enter. A title that is turned down comes back, unless the next one is being typed. */
export function QuickAdd({ label, button, focusKey, onAdd }: QuickAddProps) {
  const [title, setTitle] = useState('');
  function submit(e: SubmitEvent): void {
    e.preventDefault();
    const wanted = title.trim();
    if (!wanted) return;
    setTitle('');
    void onAdd(wanted).then((ok) => {
      if (!ok) setTitle((now) => now || wanted);
    });
  }
  return (
    <form className="quick-add" onSubmit={submit}>
      <input
        aria-label={label}
        placeholder={label}
        data-focus={focusKey}
        autoComplete="off"
        maxLength={LIMITS.title}
        value={title}
        onChange={(e) => {
          setTitle(e.target.value);
        }}
      />
      <button type="submit" className="quiet">
        {button}
      </button>
    </form>
  );
}
