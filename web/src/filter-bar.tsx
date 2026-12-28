import { useRef, useState } from 'react';
import type { Status } from '../../shared/src/api.ts';
import type { Board } from './board-changes.ts';
import { isOn, NO_FILTER } from './filter.ts';
import type { Filter } from './filter.ts';
import { strings } from './strings.ts';

const STATUSES: Status[] = ['waiting', 'working', 'done'];

interface FilterBarProps {
  board: Board;
  filter: Filter;
  /** How many cards are shown, and how many there are. */
  shown: number;
  total: number;
  onChange: (filter: Filter) => void;
}

export function FilterBar({ board, filter, shown, total, onChange }: FilterBarProps) {
  const search = useRef<HTMLInputElement>(null);
  const on = isOn(filter);
  /** On a phone the choices are behind a button, unless one of them is in use. */
  const [open, setOpen] = useState(false);
  const chosen = Boolean(filter.status || filter.label || filter.person);
  const pick = (what: 'status' | 'label' | 'person', name: string, any: string, options: [string, string][]) => (
    <select
      aria-label={name}
      className={filter[what] ? 'on' : undefined}
      value={filter[what]}
      onChange={(e) => {
        onChange({ ...filter, [what]: e.target.value });
      }}
    >
      <option value="">{any}</option>
      {options.map(([value, text]) => (
        <option key={value} value={value}>
          {text}
        </option>
      ))}
    </select>
  );
  return (
    <search className={open || chosen ? 'filters open' : 'filters'}>
      <input
        ref={search}
        type="search"
        aria-label={strings.search}
        placeholder={strings.search}
        autoComplete="off"
        value={filter.text}
        onChange={(e) => {
          onChange({ ...filter, text: e.target.value });
        }}
      />
      {!chosen && (
        <button
          type="button"
          className="outline more"
          aria-expanded={open}
          onClick={() => {
            setOpen(!open);
          }}
        >
          {strings.filter}
        </button>
      )}
      {pick(
        'status',
        strings.byStatus,
        strings.anyStatus,
        STATUSES.map((s) => [s, strings.status[s]]),
      )}
      {board.labels.length > 0 &&
        pick(
          'label',
          strings.byLabel,
          strings.anyLabel,
          board.labels.map((l) => [l.id, l.name]),
        )}
      {board.members.length > 1 &&
        pick(
          'person',
          strings.byPerson,
          strings.anyone,
          board.members.map((m) => [m.id, m.name]),
        )}
      {on && (
        <button
          type="button"
          className="quiet"
          onClick={() => {
            // The button goes.
            search.current?.focus();
            onChange(NO_FILTER);
          }}
        >
          {strings.clear}
        </button>
      )}
      <p role="status" className="hint">
        {on && (shown ? strings.cardsShown(shown, total) : strings.noneShown)}
      </p>
    </search>
  );
}
