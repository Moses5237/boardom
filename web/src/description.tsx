import { useEffect, useId, useRef, useState } from 'react';
import type { CardDetails } from '../../shared/src/api.ts';
import { LIMITS } from '../../shared/src/limits.ts';
import { CallError } from './call-error.ts';
import type { BoardStore } from './board-store.ts';
import { keepDraft, readDraft } from './drafts.ts';
import type { Draft } from './drafts.ts';
import { strings } from './strings.ts';

interface DescriptionProps {
  store: BoardStore;
  cardId: string;
  details: CardDetails;
}

const RELOAD = new Set(['conflict', 'forbidden', 'not_found']);

/** What someone typed before they could only view the board: they can still copy it. */
export function LeftDraft({ store, cardId }: { store: Pick<BoardStore, 'id' | 'userId'>; cardId: string }) {
  const [draft, setDraft] = useState(() => readDraft(store.userId, store.id, cardId));
  const section = useRef<HTMLElement>(null);
  if (!draft) return null;
  return (
    <section ref={section} aria-label={strings.unsavedText}>
      <h3>{strings.unsavedText}</h3>
      <p className="text">{draft.text}</p>
      <button
        type="button"
        className="outline"
        onClick={() => {
          // The button goes with the text.
          (section.current?.closest('dialog')?.querySelector('h2') ?? document.querySelector('h1'))?.focus();
          keepDraft(store.userId, store.id, cardId, null);
          setDraft(null);
        }}
      >
        {strings.useSaved}
      </button>
    </section>
  );
}

/** What is typed stays until the server has it: also when saving fails, the dialog closes or the page reloads.
 *  When someone saved a newer text meanwhile, both are shown. */
export function DescriptionForm({ store, cardId, details }: DescriptionProps) {
  const [draft, setDraft] = useState(() => readDraft(store.userId, store.id, cardId));
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const id = useId();
  const unsaved = draft !== null && draft.text !== details.description;
  const newer = unsaved && draft.revision !== details.revision;

  // Someone saved exactly this meanwhile. The box still holds it.
  const settled = draft !== null && !unsaved;
  useEffect(() => {
    if (settled) keepDraft(store.userId, store.id, cardId, null);
  }, [settled, store, cardId]);

  function keep(next: Draft | null): void {
    keepDraft(store.userId, store.id, cardId, next);
    setDraft(next);
  }

  async function save(): Promise<void> {
    if (busy || !draft) return;
    setBusy(true);
    setProblem('');
    try {
      // With the newer text on screen, saving means replacing it.
      const kept = await store.saveDescription(cardId, { description: draft.text, revision: details.revision });
      const now = readDraft(store.userId, store.id, cardId) ?? draft;
      // Typed on while it was being saved.
      keep(now.text === draft.text ? null : { text: now.text, revision: kept.revision });
    } catch (err) {
      setProblem(err instanceof CallError ? err.message : strings.unexpected);
      // Brings the newer text, to show beside this one, or what they may still do here.
      if (err instanceof CallError && RELOAD.has(err.code)) await store.load();
    } finally {
      setBusy(false);
      box.current?.focus();
    }
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <h3 id={id}>{strings.description}</h3>
      {newer && (
        <div role="alert">
          <p>{details.description ? strings.descriptionChanged : strings.descriptionEmpty}</p>
          <p className="text">{details.description}</p>
        </div>
      )}
      <textarea
        ref={box}
        aria-labelledby={id}
        maxLength={LIMITS.description}
        value={draft?.text ?? details.description}
        onChange={(e) => {
          const text = e.target.value;
          keep(text === details.description ? null : { text, revision: draft?.revision ?? details.revision });
        }}
      />
      <p role="alert" className="problem">
        {problem}
      </p>
      {unsaved && (
        <div className="row">
          <button type="submit" aria-disabled={busy}>
            {strings.saveDescription}
          </button>
          {newer && (
            <button
              type="button"
              className="quiet"
              onClick={() => {
                keep(null);
                box.current?.focus();
              }}
            >
              {strings.useSaved}
            </button>
          )}
          <span className="hint">{strings.draftKept}</span>
        </div>
      )}
    </form>
  );
}
