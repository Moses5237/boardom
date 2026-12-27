import {
  draggable,
  dropTargetForElements,
  monitorForElements,
} from '@atlaskit/pragmatic-drag-and-drop/element/adapter';
import { useEffect, useState } from 'react';
import type { RefObject } from 'react';

// Dragging cards. It only finds out where a card was dropped; the Move dialog does the same without it.

/** Lets a card be dragged. True while it is. */
export function useDraggableCard(ref: RefObject<HTMLElement | null>, cardId: string, enabled: boolean): boolean {
  const [dragging, setDragging] = useState(false);
  useEffect(() => {
    const element = ref.current;
    if (!element || !enabled) return undefined;
    return draggable({
      element,
      getInitialData: () => ({ cardId }),
      onDragStart: () => {
        setDragging(true);
      },
      onDrop: () => {
        setDragging(false);
      },
    });
  }, [ref, cardId, enabled]);
  return dragging;
}

/** The card that one dropped at this height would come before; null for the end of the list. The dragged
 *  card doesn't count, so dropping it where it was changes nothing. */
function cardBelow(list: HTMLElement, y: number, dragged: unknown): string | null {
  for (const element of list.querySelectorAll<HTMLElement>('[data-card]')) {
    const { top, height } = element.getBoundingClientRect();
    if (element.dataset['card'] !== dragged && y < top + height / 2) return element.dataset['card'] ?? null;
  }
  return null;
}

/** Lets cards be dropped anywhere on a list. While one is over it, `before` is where it would land. */
export function useDroppableList(ref: RefObject<HTMLElement | null>, listId: string, enabled: boolean) {
  const [over, setOver] = useState<{ before: string | null } | null>(null);
  useEffect(() => {
    const element = ref.current;
    if (!element || !enabled) return undefined;
    const leave = () => {
      setOver(null);
    };
    return dropTargetForElements({
      element,
      canDrop: ({ source }) => typeof source.data['cardId'] === 'string',
      getData: ({ input, source }) => ({
        listId,
        before: cardBelow(element, input.clientY, source.data['cardId']),
      }),
      onDrag: ({ self }) => {
        const before = self.data['before'] as string | null;
        setOver((old) => (old && old.before === before ? old : { before }));
      },
      onDragLeave: leave,
      onDrop: leave,
    });
  }, [ref, listId, enabled]);
  return over;
}

export interface Drop {
  cardId: string;
  listId: string;
  before: string | null;
}

export function useCardDrops(onDrop: (drop: Drop) => void): void {
  useEffect(
    () =>
      monitorForElements({
        onDrop: ({ source, location }) => {
          const { cardId } = source.data;
          const { listId, before } = location.current.dropTargets[0]?.data ?? {};
          if (typeof cardId !== 'string' || typeof listId !== 'string') return;
          onDrop({ cardId, listId, before: typeof before === 'string' ? before : null });
        },
      }),
    [onDrop],
  );
}
