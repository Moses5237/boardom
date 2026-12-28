import { useState } from 'react';
import type { ChecklistItem } from '../../shared/src/api.ts';
import type { Actions } from './board-actions.ts';
import { DeleteButton } from './dialog.tsx';
import { TitleForm } from './dialog-parts.tsx';
import { focusSoon } from './focus.ts';
import { Icon } from './icons.tsx';
import { QuickAdd } from './quick-add.tsx';
import { strings } from './strings.ts';

interface ChecklistProps {
  cardId: string;
  items: ChecklistItem[];
  canEdit: boolean;
  actions: Actions;
}

export function Checklist({ cardId, items, canEdit, actions }: ChecklistProps) {
  const [editing, setEditing] = useState<string | null>(null);
  const done = items.filter((item) => item.done).length;
  return (
    <section aria-label={strings.checklist}>
      <h3>{strings.checklist}</h3>
      {items.length > 0 && (
        <div className="progress">
          <progress aria-label={strings.checklist} max={items.length} value={done} />
          <p className="hint">{strings.itemsDone(done, items.length)}</p>
        </div>
      )}
      <ul className="rows">
        {items.map((item, index) => (
          <li key={item.id}>
            <div className="line">
              <label className="check">
                <input
                  type="checkbox"
                  checked={item.done}
                  disabled={!canEdit}
                  onChange={(e) => {
                    actions.changeItem(cardId, item, { done: e.target.checked });
                  }}
                />
                <span className={item.done ? 'done-item' : undefined}>{item.title}</span>
              </label>
              {canEdit && (
                <button
                  type="button"
                  className="quiet icon"
                  aria-label={strings.editItem(item.title)}
                  aria-expanded={editing === item.id}
                  data-focus={`item:${item.id}`}
                  onClick={() => {
                    setEditing(editing === item.id ? null : item.id);
                  }}
                >
                  <Icon name="more" />
                </button>
              )}
            </div>
            {editing === item.id && (
              <div className="edit">
                <TitleForm
                  title={item.title}
                  close={() => {
                    setEditing(null);
                    focusSoon(`item:${item.id}`);
                  }}
                  onSave={(title) => {
                    actions.changeItem(cardId, item, { title });
                  }}
                />
                <div className="row">
                  {index > 0 && (
                    <button
                      type="button"
                      className="quiet"
                      onClick={() => {
                        actions.moveItem(cardId, item, items, index - 1);
                      }}
                    >
                      {strings.moveUp}
                    </button>
                  )}
                  {index < items.length - 1 && (
                    <button
                      type="button"
                      className="quiet"
                      onClick={() => {
                        actions.moveItem(cardId, item, items, index + 1);
                      }}
                    >
                      {strings.moveDown}
                    </button>
                  )}
                </div>
                <DeleteButton
                  label={strings.deleteItem}
                  question={strings.askItem(item.title)}
                  onDelete={() => {
                    setEditing(null);
                    actions.deleteItem(cardId, item, items);
                  }}
                />
              </div>
            )}
          </li>
        ))}
      </ul>
      {canEdit && (
        <QuickAdd
          label={strings.newItem}
          button={strings.addItem}
          focusKey="add:item"
          onAdd={(title) => actions.addItem(cardId, title)}
        />
      )}
    </section>
  );
}
