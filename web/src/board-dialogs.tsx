import { useState } from 'react';
import type { Actions } from './board-actions.ts';
import type { List } from './board-changes.ts';
import { DeleteButton, Dialog } from './dialog.tsx';
import { places, Select, TitleForm } from './dialog-parts.tsx';
import { strings } from './strings.ts';

// Each action closes the dialog first and changes the board after, so the change decides on the focus.

interface ListDialogProps {
  list: List;
  index: number;
  count: number;
  actions: Actions;
  onClose: () => void;
}

export function ListDialog({ list, index, count, actions, onClose }: ListDialogProps) {
  const [place, setPlace] = useState(index);
  const { id, title, cards } = list;
  return (
    <Dialog title={title} onClose={onClose}>
      {(close) => (
        <>
          <TitleForm
            title={title}
            close={close}
            onSave={(wanted) => {
              actions.renameList(id, wanted);
            }}
          />
          {count > 1 && (
            <>
              <h3>{strings.moveList}</h3>
              <Select
                label={strings.place}
                value={String(place)}
                options={places(count)}
                onPick={(next) => {
                  setPlace(Number(next));
                }}
              />
              <button
                type="button"
                onClick={() => {
                  close();
                  if (place !== index) actions.moveList(id, title, place);
                }}
              >
                {strings.move}
              </button>
            </>
          )}
          <h3>{strings.deleteList}</h3>
          <DeleteButton
            label={strings.deleteList}
            question={
              cards.length ? strings.askList(title, strings.cardCount(cards.length)) : strings.askEmptyList(title)
            }
            onDelete={() => {
              close();
              actions.deleteList(id, title);
            }}
          />
        </>
      )}
    </Dialog>
  );
}

export function BoardDialog({ title, actions, onClose }: { title: string; actions: Actions; onClose: () => void }) {
  return (
    <Dialog title={strings.boardMenu} onClose={onClose}>
      {(close) => (
        <>
          <TitleForm title={title} close={close} onSave={actions.renameBoard} />
          <h3>{strings.deleteBoard}</h3>
          <DeleteButton
            label={strings.deleteBoard}
            question={strings.askBoard(title)}
            onDelete={() => {
              close();
              actions.deleteBoard(title);
            }}
          />
        </>
      )}
    </Dialog>
  );
}
