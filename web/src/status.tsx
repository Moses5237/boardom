import type { Status } from '../../shared/src/api.ts';
import type { Actions } from './board-actions.ts';
import type { Card } from './board-changes.ts';
import { strings } from './strings.ts';

const STATUSES: { value: Status; icon: string }[] = [
  { value: 'waiting', icon: '○' },
  { value: 'working', icon: '◐' },
  { value: 'done', icon: '✓' },
];

interface StatusProps {
  card: Card;
  canEdit: boolean;
  actions: Actions;
}

/** A card's status, by icon and word; for those who may, a way to change it in one step. */
export function StatusSelect({ card, canEdit, actions }: StatusProps) {
  if (!canEdit) {
    const icon = STATUSES.find((s) => s.value === card.status)?.icon;
    return (
      <span className={`status status-${card.status}`}>
        <span aria-hidden="true">{icon}</span> {strings.status[card.status]}
      </span>
    );
  }
  return (
    <select
      className={`status status-${card.status}`}
      aria-label={strings.statusOf(card.title)}
      value={card.status}
      onChange={(e) => {
        const picked = STATUSES.find((s) => s.value === e.target.value);
        if (picked) actions.setStatus(card, picked.value);
      }}
    >
      {STATUSES.map(({ value, icon }) => (
        <option key={value} value={value}>
          {icon} {strings.status[value]}
        </option>
      ))}
    </select>
  );
}
