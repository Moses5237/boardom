import { attachClosestEdge } from '@atlaskit/pragmatic-drag-and-drop-hitbox/closest-edge/attach-closest-edge';
import { extractClosestEdge } from '@atlaskit/pragmatic-drag-and-drop-hitbox/closest-edge/extract-closest-edge';
import { combine } from '@atlaskit/pragmatic-drag-and-drop/combine';
import {
  draggable,
  dropTargetForElements,
  monitorForElements,
} from '@atlaskit/pragmatic-drag-and-drop/element/adapter';
import { useEffect, useState } from 'react';
import type { RefObject } from 'react';

// Dragging cards. It only finds out where a card was dropped; the Move dialog does the same without it.

export type Edge = 'top' | 'bottom' | null;

/** Lets a card be dragged, and shows on which side of it another would land. */
export function useDraggableCard(ref: RefObject<HTMLElement | null>, cardId: string, enabled: boolean) {
  const [edge, setEdge] = useState<Edge>(null);
  const [dragging, setDragging] = useState(false);
  useEffect(() => {
    const element = ref.current;
    if (!element || !enabled) return undefined;
    return combine(
      draggable({
        element,
        getInitialData: () => ({ cardId }),
        onDragStart: () => {
          setDragging(true);
        },
        onDrop: () => {
          setDragging(false);
        },
      }),
      dropTargetForElements({
        element,
        canDrop: ({ source }) => typeof source.data['cardId'] === 'string' && source.data['cardId'] !== cardId,
        getData: ({ input }) =>
          attachClosestEdge({ overCard: cardId }, { element, input, allowedEdges: ['top', 'bottom'] }),
        onDrag: ({ self }) => {
          setEdge(extractClosestEdge(self.data) as Edge);
        },
        onDragLeave: () => {
          setEdge(null);
        },
        onDrop: () => {
          setEdge(null);
        },
      }),
    );
  }, [ref, cardId, enabled]);
  return { edge, dragging };
}

/** Lets cards be dropped on a list: below its last card, when not on a card. */
export function useDroppableList(ref: RefObject<HTMLElement | null>, listId: string, enabled: boolean): boolean {
  const [over, setOver] = useState(false);
  useEffect(() => {
    const element = ref.current;
    if (!element || !enabled) return undefined;
    return dropTargetForElements({
      element,
      canDrop: ({ source }) => typeof source.data['cardId'] === 'string',
      getData: () => ({ overList: listId }),
      onDragEnter: () => {
        setOver(true);
      },
      onDragLeave: () => {
        setOver(false);
      },
      onDrop: () => {
        setOver(false);
      },
    });
  }, [ref, listId, enabled]);
  return over;
}

export interface Drop {
  cardId: string;
  listId: string;
  /** The card it was dropped on, and on which side; null for the end of the list. */
  on: { cardId: string; edge: Edge } | null;
}

export function useCardDrops(onDrop: (drop: Drop) => void): void {
  useEffect(
    () =>
      monitorForElements({
        onDrop: ({ source, location }) => {
          const { cardId } = source.data;
          const targets = location.current.dropTargets;
          const card = targets.find((target) => 'overCard' in target.data);
          const listId = targets.find((target) => 'overList' in target.data)?.data['overList'];
          if (typeof cardId !== 'string' || typeof listId !== 'string') return;
          const on = card?.data['overCard'];
          onDrop({
            cardId,
            listId,
            on: card && typeof on === 'string' ? { cardId: on, edge: extractClosestEdge(card.data) as Edge } : null,
          });
        },
      }),
    [onDrop],
  );
}
