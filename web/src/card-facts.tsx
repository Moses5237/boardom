import type { Label, Named } from '../../shared/src/api.ts';
import type { Card } from './board-changes.ts';
import { dayText, today } from './days.ts';
import { Icon } from './icons.tsx';
import { initials } from './initials.ts';
import { strings } from './strings.ts';
import { tintOf } from './tint.ts';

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

export function Face({ id, name }: Named) {
  return (
    <span className={`avatar ${tintOf(id)}`} aria-hidden="true">
      {initials(name)}
    </span>
  );
}

const FACES = 3;

/** A few people as small round faces, and how many more there are. */
export function Faces({ people }: { people: Named[] }) {
  const more = people.length - FACES;
  return (
    <span className="faces" aria-hidden="true">
      {people.slice(0, FACES).map((p) => (
        <Face key={p.id} {...p} />
      ))}
      {more > 0 && <span className="avatar">+{more}</span>}
    </span>
  );
}

interface FactsProps {
  card: Card;
  labels: Label[];
  members: Named[];
}

/** What else a card says on the board: labels, due date, checklist, comments and who is on it. */
export function CardFacts({ card, labels, members }: FactsProps) {
  const people = members.filter((m) => card.assignees.includes(m.id));
  if (!card.due && !card.items && !card.labels.length && !card.comments && !people.length) return null;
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
      {card.comments > 0 && (
        <span className="fact">
          <Icon name="comment" /> <span aria-hidden="true">{card.comments}</span>
          <span className="unseen">{strings.commentCount(card.comments)}</span>
        </span>
      )}
      {people.length > 0 && (
        <>
          <span className="unseen">{strings.onCard(people.map((p) => p.name).join(', '))}</span>
          <Faces people={people} />
        </>
      )}
    </div>
  );
}
