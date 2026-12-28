import { useId, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { flushSync } from 'react-dom';
import { Icon } from './icons.tsx';
import type { IconName } from './icons.tsx';

export interface MenuItem {
  /** When two may have the same text. */
  key?: string;
  text: string;
  icon: IconName;
  danger?: boolean;
  run: () => void;
}

const GAP = 4;

function markFirst(item: HTMLButtonElement | null): void {
  item?.setAttribute('autofocus', '');
}

/** A ⋯ button with a list of actions. The browser's own popover: it closes on Esc or a press elsewhere, and
 *  is never cut off by the list it is in. */
export function Menu({ label, items }: { label: string; items: MenuItem[] }) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);

  function place(): void {
    const [from, box] = [button.current, menu.current];
    if (!from || !box) return;
    const at = from.getBoundingClientRect();
    const below = at.bottom + GAP + box.offsetHeight <= window.innerHeight;
    box.style.top = `${Math.max(GAP, below ? at.bottom + GAP : at.top - GAP - box.offsetHeight)}px`;
    box.style.left = `${Math.max(GAP, Math.min(at.right - box.offsetWidth, window.innerWidth - box.offsetWidth - GAP))}px`;
  }

  function move(e: KeyboardEvent<HTMLDivElement>): void {
    const all = [...e.currentTarget.querySelectorAll('button')];
    const at = all.findIndex((item) => item === document.activeElement);
    const next = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: -1 }[e.key];
    if (e.key === 'Tab') menu.current?.hidePopover();
    if (next === undefined) return;
    e.preventDefault();
    all.at(next % all.length)?.focus();
  }

  return (
    <>
      <button
        ref={button}
        type="button"
        className="quiet icon"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        popoverTarget={id}
      >
        <Icon name="more" />
      </button>
      <div
        ref={menu}
        id={id}
        role="menu"
        aria-label={label}
        className="menu"
        popover="auto"
        onKeyDown={move}
        onBeforeToggle={(e) => {
          if (e.newState !== 'open') return;
          e.currentTarget.classList.remove('placed');
          // Drawn before it shows, so the browser can focus the first one at once: no key press is lost.
          flushSync(() => {
            setOpen(true);
          });
        }}
        onToggle={(e) => {
          // Taken out only now: the focus goes back to the button from the item that has it.
          setOpen(e.newState === 'open');
          if (e.newState !== 'open') return;
          place();
          e.currentTarget.classList.add('placed');
        }}
      >
        {/* Only while it is open: a board has many cards. */}
        {open &&
          items.map(({ key, text, icon, danger, run }, i) => (
            <button
              key={key ?? text}
              type="button"
              role="menuitem"
              // React's autoFocus calls focus() instead, before there is anything to focus.
              ref={i === 0 ? markFirst : undefined}
              tabIndex={-1}
              className={danger ? 'danger' : undefined}
              onClick={() => {
                menu.current?.hidePopover();
                run();
              }}
            >
              <Icon name={icon} /> {text}
            </button>
          ))}
      </div>
    </>
  );
}
