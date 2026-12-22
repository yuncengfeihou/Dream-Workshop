import { useEffect, useRef, useState } from 'react';
import type { DragEvent, KeyboardEvent, PointerEvent as ReactPointerEvent, TouchEvent as ReactTouchEvent } from 'react';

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
  onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
  onTouchStart: (event: ReactTouchEvent<HTMLElement>) => void;
}

export interface DragRowProps {
  'data-dragging': 'true' | '';
  'data-drag-over': DropPosition | '';
  'data-drag-row-id': string;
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
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const getIdRef = useRef(getId);
  getIdRef.current = getId;
  const onReorderRef = useRef(onReorder);
  onReorderRef.current = onReorder;
  const canReorderPairRef = useRef(canReorderPair);
  canReorderPairRef.current = canReorderPair;
  const dragIdRef = useRef<string | null>(null);
  const activeDragCleanupRef = useRef<(() => void) | null>(null);
  const currentPointerIdRef = useRef<number>(-1);

  const clear = () => {
    setDraggingId(null);
    setDropTarget(null);
  };

  useEffect(() => {
    return () => {
      activeDragCleanupRef.current?.();
      activeDragCleanupRef.current = null;
      currentPointerIdRef.current = -1;
      dragIdRef.current = null;
    };
  }, []);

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

  const resolveDropTarget = (
    dragId: string,
    clientX: number,
    clientY: number,
  ): { id: string; position: DropPosition } | null => {
    if (typeof document === 'undefined') return null;
    const hit = document.elementFromPoint(clientX, clientY);
    if (!hit) return null;
    const currentItems = itemsRef.current;
    const validIds = new Set(currentItems.map((entry) => getIdRef.current(entry)));
    let node: Element | null = hit;
    let row: HTMLElement | null = null;
    while (node) {
      const candidate = node.closest?.('[data-drag-row-id]') as HTMLElement | null;
      if (!candidate) break;
      const candidateId = candidate.getAttribute('data-drag-row-id') || '';
      if (candidateId && validIds.has(candidateId)) {
        row = candidate;
        break;
      }
      node = candidate.parentElement;
    }
    if (!row) return null;
    const targetId = row.getAttribute('data-drag-row-id') || '';
    if (!targetId || targetId === dragId) return null;
    const pairCheck = canReorderPairRef.current;
    if (pairCheck && !pairCheck(dragId, targetId, currentItems)) return null;
    const rect = row.getBoundingClientRect();
    const position: DropPosition = clientY < rect.top + rect.height / 2 ? 'before' : 'after';
    return { id: targetId, position };
  };

  const finishTouchDrag = (dragId: string, clientX: number, clientY: number, cancelled: boolean) => {
    if (activeDragCleanupRef.current) {
      activeDragCleanupRef.current();
      activeDragCleanupRef.current = null;
    }
    currentPointerIdRef.current = -1;
    dragIdRef.current = null;
    if (!cancelled) {
      const target = resolveDropTarget(dragId, clientX, clientY);
      if (target) {
        onReorderRef.current(dragId, target.id, target.position, 'drag');
      }
    }
    clear();
  };

  const startTouchDrag = (
    dragId: string,
    handle: HTMLElement,
    pointerId: number,
    listen: 'pointer' | 'touch',
  ) => {
    if (activeDragCleanupRef.current) {
      activeDragCleanupRef.current();
      activeDragCleanupRef.current = null;
    }
    handle.style.touchAction = 'none';
    dragIdRef.current = dragId;
    currentPointerIdRef.current = pointerId;

    const handlePointerMove = (event: PointerEvent) => {
      if (event.pointerId !== currentPointerIdRef.current) return;
      event.preventDefault();
      const activeId = dragIdRef.current;
      if (!activeId) return;
      const target = resolveDropTarget(activeId, event.clientX, event.clientY);
      if (!target) {
        setDropTarget((prev) => (prev ? null : prev));
        return;
      }
      setDropTarget((prev) =>
        prev && prev.id === target.id && prev.position === target.position ? prev : target,
      );
    };

    const handlePointerUp = (event: PointerEvent) => {
      if (event.pointerId !== currentPointerIdRef.current) return;
      const activeId = dragIdRef.current;
      if (!activeId) return;
      finishTouchDrag(activeId, event.clientX, event.clientY, false);
    };

    const handlePointerCancel = (event: PointerEvent) => {
      if (event.pointerId !== currentPointerIdRef.current) return;
      const activeId = dragIdRef.current;
      if (activeId) finishTouchDrag(activeId, event.clientX, event.clientY, true);
      else clear();
    };

    const touchPoint = (event: TouchEvent): { x: number; y: number } | null => {
      const touch = event.touches[0] || event.changedTouches[0];
      if (!touch) return null;
      return { x: touch.clientX, y: touch.clientY };
    };

    const handleTouchMove = (event: TouchEvent) => {
      event.preventDefault();
      const activeId = dragIdRef.current;
      const point = touchPoint(event);
      if (!activeId || !point) return;
      const target = resolveDropTarget(activeId, point.x, point.y);
      if (!target) {
        setDropTarget((prev) => (prev ? null : prev));
        return;
      }
      setDropTarget((prev) =>
        prev && prev.id === target.id && prev.position === target.position ? prev : target,
      );
    };

    const handleTouchEnd = (event: TouchEvent) => {
      const activeId = dragIdRef.current;
      if (!activeId) return;
      const touch = event.changedTouches[0];
      finishTouchDrag(activeId, touch?.clientX ?? 0, touch?.clientY ?? 0, false);
    };

    const handleTouchCancel = (event: TouchEvent) => {
      const activeId = dragIdRef.current;
      if (!activeId) return;
      const touch = event.changedTouches[0];
      finishTouchDrag(activeId, touch?.clientX ?? 0, touch?.clientY ?? 0, true);
    };

    if (listen === 'pointer') {
      window.addEventListener('pointermove', handlePointerMove, { passive: false });
      window.addEventListener('pointerup', handlePointerUp);
      window.addEventListener('pointercancel', handlePointerCancel);
      activeDragCleanupRef.current = () => {
        window.removeEventListener('pointermove', handlePointerMove);
        window.removeEventListener('pointerup', handlePointerUp);
        window.removeEventListener('pointercancel', handlePointerCancel);
      };
    } else {
      window.addEventListener('touchmove', handleTouchMove, { passive: false });
      window.addEventListener('touchend', handleTouchEnd);
      window.addEventListener('touchcancel', handleTouchCancel);
      activeDragCleanupRef.current = () => {
        window.removeEventListener('touchmove', handleTouchMove);
        window.removeEventListener('touchend', handleTouchEnd);
        window.removeEventListener('touchcancel', handleTouchCancel);
      };
    }
    setDraggingId(dragId);
    setDropTarget(null);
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
    onPointerDown: (event) => {
      if (disabled) return;
      if (event.pointerType === 'mouse') return;
      if (event.button !== undefined && event.button !== 0) return;
      if (dragIdRef.current !== null) return;
      event.preventDefault();
      const id = getId(item);
      startTouchDrag(id, event.currentTarget, event.pointerId, 'pointer');
    },
    onTouchStart: (event) => {
      if (disabled) return;
      if (typeof window !== 'undefined' && 'PointerEvent' in window) return;
      if (event.touches.length !== 1) return;
      if (dragIdRef.current !== null) return;
      event.preventDefault();
      const id = getId(item);
      startTouchDrag(id, event.currentTarget, -1, 'touch');
    },
  });

  const getRowProps = (item: T): DragRowProps => {
    const itemId = getId(item);
    return {
      'data-dragging': draggingId === itemId ? 'true' : '',
      'data-drag-over': dropTarget?.id === itemId ? dropTarget.position : '',
      'data-drag-row-id': itemId,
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
