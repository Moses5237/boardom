import { useState } from 'react';
import { COLOURS } from '../../shared/src/api.ts';
import type { Colour, Label } from '../../shared/src/api.ts';
import { LIMITS } from '../../shared/src/limits.ts';
import { CallError } from './call-error.ts';
import type { Actions } from './board-actions.ts';
import type { Board, Card } from './board-changes.ts';
import { Chip } from './card-facts.tsx';
import { DeleteButton, Dialog } from './dialog.tsx';
import { Select } from './dialog-parts.tsx';
import { focusSoon } from './focus.ts';
import { Field, Form } from './form.tsx';
import { Icon } from './icons.tsx';
import { strings } from './strings.ts';

/** Which of the board's labels a card has. */
export function LabelPicker({ card, labels, actions }: { card: Card; labels: Label[]; actions: Actions }) {
  return (
    <section aria-label={strings.labels}>
      <h3>{strings.labels}</h3>
      {labels.length === 0 && <p className="hint">{strings.noLabels}</p>}
      {labels.map((label) => (
        <label key={label.id} className="check">
          <input
            type="checkbox"
            checked={card.labels.includes(label.id)}
            onChange={(e) => {
              actions.setLabel(card, label, e.target.checked);
            }}
          />
          <Chip label={label} />
        </label>
      ))}
    </section>
  );
}

interface LabelFormProps {
  label: Label | null;
  submit: string;
  onSave: (name: string, colour: Colour) => void;
}

function LabelForm({ label, submit, onSave }: LabelFormProps) {
  const [colour, setColour] = useState<Colour>(label?.colour ?? 'blue');
  return (
    <Form
      submit={submit}
      onSubmit={(field) => {
        const name = field('name').trim();
        if (!name) return Promise.reject(new CallError('bad_name', strings.enterName));
        onSave(name, colour);
        return Promise.resolve();
      }}
    >
      <Field
        label={strings.labelName}
        name="name"
        defaultValue={label?.name}
        autoComplete="off"
        maxLength={LIMITS.labelName}
        data-focus={label ? undefined : 'add:label'}
      />
      <Select
        label={strings.colour}
        value={colour}
        options={COLOURS.map((c) => [c, strings.colours[c]])}
        onPick={(picked) => {
          setColour(COLOURS.find((c) => c === picked) ?? colour);
        }}
      />
    </Form>
  );
}

/** Makes, changes and deletes the labels of a board. */
export function LabelsDialog({ board, actions, onClose }: { board: Board; actions: Actions; onClose: () => void }) {
  const [editing, setEditing] = useState<string | null>(null);
  return (
    <Dialog title={strings.labels} onClose={onClose}>
      {() => (
        <>
          <ul className="rows">
            {board.labels.map((label) => (
              <li key={label.id}>
                <div className="line">
                  <span>
                    <Chip label={label} />
                  </span>
                  <button
                    type="button"
                    className="quiet icon"
                    aria-label={strings.editLabel(label.name)}
                    aria-expanded={editing === label.id}
                    data-focus={`label:${label.id}`}
                    onClick={() => {
                      setEditing(editing === label.id ? null : label.id);
                    }}
                  >
                    <Icon name="more" />
                  </button>
                </div>
                {editing === label.id && (
                  <div className="edit">
                    <LabelForm
                      label={label}
                      submit={strings.save}
                      onSave={(name, colour) => {
                        setEditing(null);
                        focusSoon(`label:${label.id}`);
                        actions.changeLabel({ id: label.id, name, colour });
                      }}
                    />
                    <DeleteButton
                      label={strings.deleteLabel}
                      question={strings.askLabel(label.name)}
                      onDelete={() => {
                        setEditing(null);
                        actions.deleteLabel(label);
                      }}
                    />
                  </div>
                )}
              </li>
            ))}
          </ul>
          <h3>{strings.newLabel}</h3>
          <LabelForm
            label={null}
            submit={strings.addLabel}
            onSave={(name, colour) => {
              focusSoon('add:label');
              void actions.addLabel({ id: crypto.randomUUID(), name, colour });
            }}
          />
        </>
      )}
    </Dialog>
  );
}
