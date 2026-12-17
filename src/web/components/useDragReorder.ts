import { useState } from 'react';
import type { DragEvent, KeyboardEvent } from 'react';

export type DropPosition = 'before' | 'after';
export type ReorderSource = 'drag' | 'keyboard';

export interface UseDragReorderOptions<T> {
  items: T[];
  getId: (item: T) => string;
  onReorder: (
    draggedId: string,
    targetId: string,
    position: DropPosition,
    source: ReorderSource,
  ) => void;
  disabled?: boolean;
  getLabel?: (item: T) => string;
  canReorderPair?: (draggedId: string, targetId: string, items: T[]) => boolean;
  findNeighbor?: (id: string, direction: -1 | 1, items: T[]) => string | null;
}

export interface DragHandleProps {
  draggable: boolean;
  tabIndex: number;
  role: 'button';
  'aria-label': string;
  onDragStart: (event: DragEvent<HTMLElement>) => void;
  onDragEnd: () => void;
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
}

export interface DragRowProps {
  'data-dragging': 'true' | '';
  'data-drag-over': DropPosition | '';
  onDragOver: (event: DragEvent<HTMLElement>) => void;
  onDragLeave: (event: DragEvent<HTMLElement>) => void;
  onDrop: (event: DragEvent<HTMLElement>) => void;
}

export function useDragReorder<T>({
  items,
  getId,
  onReorder,
  disabled = false,
  getLabel,
  canReorderPair,
  findNeighbor,
}: UseDragReorderOptions<T>) {
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{ id: string; position: DropPosition } | null>(null);

  const clear = () => {
    setDraggingId(null);
    setDropTarget(null);
  };

  const moveByKeyboard = (item: T, direction: -1 | 1) => {
    const draggedId = getId(item);
    let targetId: string | null = null;
    if (findNeighbor) {
      targetId = findNeighbor(draggedId, direction, items);
    } else {
      const idx = items.findIndex((entry) => getId(entry) === draggedId);
      const neighbor = idx >= 0 ? items[idx + direction] : undefined;
      targetId = neighbor ? getId(neighbor) : null;
    }
    if (!targetId || targetId === draggedId) return;
    if (canReorderPair && !canReorderPair(draggedId, targetId, items)) return;
    onReorder(draggedId, targetId, direction < 0 ? 'before' : 'after', 'keyboard');
  };

  const getHandleProps = (item: T): DragHandleProps => ({
    draggable: !disabled,
    tabIndex: 0,
    role: 'button',
    'aria-label': getLabel ? getLabel(item) : '拖拽排序',
    onDragStart: (event) => {
      if (disabled) {
        event.preventDefault();
        return;
      }
      const id = getId(item);
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', id);
      setDraggingId(id);
      setDropTarget(null);
    },
    onDragEnd: clear,
    onKeyDown: (event) => {
      if (disabled) return;
      if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
      event.preventDefault();
      moveByKeyboard(item, event.key === 'ArrowUp' ? -1 : 1);
    },
  });

  const getRowProps = (item: T): DragRowProps => {
    const itemId = getId(item);
    return {
      'data-dragging': draggingId === itemId ? 'true' : '',
      'data-drag-over': dropTarget?.id === itemId ? dropTarget.position : '',
      onDragOver: (event) => {
        if (disabled || !draggingId || draggingId === itemId) return;
        if (canReorderPair && !canReorderPair(draggingId, itemId, items)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        const rect = event.currentTarget.getBoundingClientRect();
        const position: DropPosition =
          event.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
        if (dropTarget?.id !== itemId || dropTarget.position !== position) {
          setDropTarget({ id: itemId, position });
        }
      },
      onDragLeave: (event) => {
        if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
        if (dropTarget?.id === itemId) setDropTarget(null);
      },
      onDrop: (event) => {
        event.preventDefault();
        if (disabled || !draggingId || draggingId === itemId) {
          clear();
          return;
        }
        const position: DropPosition =
          dropTarget?.id === itemId ? dropTarget.position : 'before';
        if (canReorderPair && !canReorderPair(draggingId, itemId, items)) {
          clear();
          return;
        }
        onReorder(draggingId, itemId, position, 'drag');
        clear();
      },
    };
  };

  return { draggingId, dropTarget, getHandleProps, getRowProps };
}
