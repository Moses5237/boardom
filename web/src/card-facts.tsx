import type { Label } from '../../shared/src/api.ts';
import type { Card } from './board-changes.ts';
import { dayText, today } from './days.ts';
import { Icon } from './icons.tsx';
import { strings } from './strings.ts';

export function Chip({ label }: { label: Label }) {
  return <span className={`chip ${label.colour}`}>{label.name}</span>;
}

/** When a card is due. A date that has passed says so, until the card is done. */
export function Due({ card }: { card: Card }) {
  if (!card.due) return null;
  if (card.due < today() && card.status !== 'done') {
    return (
      <span className="fact overdue">
        <Icon name="late" /> {strings.overdue(dayText(card.due))}
      </span>
    );
  }
  return (
    <span className="fact">
      <Icon name="date" /> {strings.due(dayText(card.due))}
    </span>
  );
}

/** What else a card says on the board: its labels, due date and checklist. */
export function CardFacts({ card, labels }: { card: Card; labels: Label[] }) {
  if (!card.due && !card.items && !card.labels.length) return null;
  return (
    <div className="facts">
      {labels
        .filter((l) => card.labels.includes(l.id))
        .map((l) => (
          <Chip key={l.id} label={l} />
        ))}
      <Due card={card} />
      {card.items > 0 && (
        <span className={card.itemsDone === card.items ? 'fact all-done' : 'fact'}>
          <Icon name="check" /> {strings.itemsDone(card.itemsDone, card.items)}
        </span>
      )}
    </div>
  );
}
