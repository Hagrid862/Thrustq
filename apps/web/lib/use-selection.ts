'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  findSelection,
  moveSelection,
  reconcileSelection,
  type Selection,
  type SelectionColumns,
  type SelectionMove,
} from './selection';
import { useShortcut } from './shortcuts/hooks';

/** Selections by `memoryKey`, so they survive opening an issue and coming back (F9). Gone on reload. */
const memory = new Map<string, Selection>();

type Options = {
  /** Which keys move it: `J` / `K` and `↑` / `↓` in a list; the four arrows (and `J` / `K`) on a board. */
  kind: 'list' | 'board';
  /** The ids in visual order: one column for a list, one per status for a board. */
  columns: SelectionColumns;
  /** `Enter` on the selected item. */
  onOpen?: (id: string) => void;
  /** Names this list or board (its address), to remember the selection while the app is open. */
  memoryKey?: string;
  /** `false` stops the keys. At most one selection on screen listens. */
  enabled?: boolean;
};

/**
 * The selection of one list or board, with its keys bound in the shortcut registry. The selected item also
 * holds focus, through one roving `tabindex`, so screen readers announce it: spread `itemProps(id)` on
 * each row or card and add the role and `aria-selected` its pattern needs. Style it with `data-selected`
 * (`surface/selected` and a 1 px `accent/focus` inner outline, not the focus ring).
 */
export function useSelection({ kind, columns, onOpen, memoryKey, enabled = true }: Options) {
  const remembered = () => (memoryKey ? (memory.get(memoryKey) ?? null) : null);
  const [state, setState] = useState(() => ({ key: memoryKey, selection: remembered() }));
  const stored = state.key === memoryKey ? state.selection : remembered();
  const selection = reconcileSelection(columns, stored);
  const selectedId = selection?.id ?? null;
  const tabStop = selectedId ?? columns.find((items) => items.length > 0)?.[0];

  const elements = useRef(new Map<string, HTMLElement>());
  const hasFocus = useRef(false);
  const restoreFocus = useRef(stored !== null);

  const store = (next: Selection) => {
    if (memoryKey) memory.set(memoryKey, next);
    setState({ key: memoryKey, selection: next });
  };

  // Keeps the position current, so a removed item hands over to its neighbor. An empty (still loading)
  // list keeps what it had.
  useEffect(() => {
    if (!selection) return;
    if (selection.id === stored?.id && selection.column === stored.column && selection.row === stored.row) return;
    store(selection);
  });

  // Focus follows a selection that moved on its own (its item left the list), and returns with the list.
  useLayoutEffect(() => {
    if (!selectedId) return;
    const lost = document.activeElement === document.body;
    if (lost && (hasFocus.current || restoreFocus.current)) elements.current.get(selectedId)?.focus();
    restoreFocus.current = false;
  }, [selectedId]);

  const select = (id: string) => {
    const next = findSelection(columns, id);
    if (next && next.id !== stored?.id) store(next);
  };

  const move = (direction: SelectionMove) => {
    const next = moveSelection(columns, selection, direction);
    if (!next) return false;
    store(next);
    elements.current.get(next.id)?.focus();
    return true;
  };

  const open = () => {
    if (!selectedId || !onOpen) return false;
    onOpen(selectedId);
    return true;
  };

  const list = enabled && kind === 'list';
  const board = enabled && kind === 'board';
  useShortcut('list.next', () => move('down'), { enabled: list });
  useShortcut('list.previous', () => move('up'), { enabled: list });
  useShortcut('list.open', open, { enabled: list });
  useShortcut('board.down', () => move('down'), { enabled: board });
  useShortcut('board.up', () => move('up'), { enabled: board });
  useShortcut('board.left', () => move('left'), { enabled: board });
  useShortcut('board.right', () => move('right'), { enabled: board });
  useShortcut('board.open', open, { enabled: board });

  const itemProps = (id: string) => ({
    ref: (element: HTMLElement | null) => {
      if (!element) return;
      elements.current.set(id, element);
      return () => {
        elements.current.delete(id);
      };
    },
    tabIndex: id === tabStop ? 0 : -1,
    'data-selection-item': '',
    'data-selected': id === selectedId ? '' : undefined,
    onFocus: () => {
      hasFocus.current = true;
      select(id);
    },
    onBlur: () => {
      hasFocus.current = false;
    },
  });

  return { selectedId, select, move, itemProps };
}
