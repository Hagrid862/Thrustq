'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { clearGroupMemory } from './list/group-memory';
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

/** Forgets every remembered selection, and the open groups of the lists with them: a test starts from none. */
export function clearSelectionMemory() {
  memory.clear();
  clearGroupMemory();
}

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

/** What a row or card spreads: the roving tab stop, the marks the styles read and the focus handlers. Stable while nothing changes. */
export type SelectionItemProps = {
  ref: (element: HTMLElement | null) => (() => void) | undefined;
  tabIndex: 0 | -1;
  'data-selection-item': '';
  'data-selected': '' | undefined;
  onFocus: () => void;
  onBlur: () => void;
};

/**
 * The selection of one list or board, with its keys bound in the shortcut registry. The selected item also
 * holds focus, through one roving `tabindex`, so screen readers announce it: spread `itemProps(id)` on
 * each row or card and add the role and `aria-selected` its pattern needs. Style it with `data-selected`
 * (`surface/selected` and a 1 px `accent/focus` inner outline, not the focus ring).
 *
 * A virtualized list may draw only some of its items: keep the selected one drawn, and when a key moves the
 * selection to one that isn't yet, it takes focus (and the browser scrolls to it) as soon as it is.
 * `itemProps(id)` returns the same object while its values hold, so a memoized row doesn't re-render for it.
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
  const pendingFocus = useRef<string | null>(null);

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

  // Focus follows the selection: to an item a key just moved it to (once it is drawn), to one that moved on its own
  // (its item left the list), to one a reorder took out of the page for a moment, and back with the list.
  useLayoutEffect(() => {
    if (!selectedId) return;
    // A focus request for a row that is no longer the selection (it left the list before it was drawn) is stale.
    if (pendingFocus.current !== null && pendingFocus.current !== selectedId) pendingFocus.current = null;
    const element = elements.current.get(selectedId);
    if (!element) return;
    if (pendingFocus.current === selectedId) {
      pendingFocus.current = null;
      element.focus();
    } else if (document.activeElement === document.body && (hasFocus.current || restoreFocus.current)) {
      element.focus();
    }
    restoreFocus.current = false;
  });

  const select = (id: string) => {
    const next = findSelection(columns, id);
    if (next && next.id !== stored?.id) store(next);
  };

  const focusItem = (id: string) => {
    const element = elements.current.get(id);
    if (element) element.focus();
    else pendingFocus.current = id;
  };

  const move = (direction: SelectionMove) => {
    const next = moveSelection(columns, selection, direction);
    if (!next) return false;
    store(next);
    focusItem(next.id);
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

  // The same functions for the life of the hook, reaching the current render's through a ref.
  const latest = useRef({ select });
  useLayoutEffect(() => {
    latest.current = { select };
  });
  const handlers = useRef(new Map<string, Pick<SelectionItemProps, 'ref' | 'onFocus'>>());
  const cached = useRef(new Map<string, { key: string; props: SelectionItemProps }>());
  const onBlur = useRef(() => {
    hasFocus.current = false;
  }).current;

  const handlersOf = (id: string) => {
    let handler = handlers.current.get(id);
    if (!handler) {
      handler = {
        ref: (element) => {
          if (!element) return;
          elements.current.set(id, element);
          return () => {
            // An item that is drawn again somewhere else (a board card in its new column) is a new node: focus that
            // was on this one goes to the new one, which takes it once it is drawn.
            if (document.activeElement === element) restoreFocus.current = true;
            elements.current.delete(id);
            handlers.current.delete(id);
            cached.current.delete(id);
          };
        },
        onFocus: () => {
          hasFocus.current = true;
          latest.current.select(id);
        },
      };
      handlers.current.set(id, handler);
    }
    return handler;
  };

  const itemProps = (id: string): SelectionItemProps => {
    const tabIndex = id === tabStop ? 0 : -1;
    const isSelected = id === selectedId;
    const key = `${tabIndex}${isSelected}`;
    const known = cached.current.get(id);
    if (known?.key === key) return known.props;
    const props: SelectionItemProps = {
      ...handlersOf(id),
      onBlur,
      tabIndex,
      'data-selection-item': '',
      'data-selected': isSelected ? '' : undefined,
    };
    cached.current.set(id, { key, props });
    return props;
  };

  /** Focuses the selected item (the browser scrolls it into view): before a picker opens on it, say. */
  const focusSelected = () => {
    if (selectedId) focusItem(selectedId);
  };

  /**
   * Asks for focus to go back to the selected item if it is lost in the next render: a picker closed by a pick that moves
   * the item (a board card changing column), where the picker's own focus return finds the old node gone.
   */
  const keepFocus = useCallback(() => {
    restoreFocus.current = true;
  }, []);

  return {
    selectedId,
    select,
    move,
    itemProps,
    focusSelected,
    keepFocus,
    elementOf: (id: string) => elements.current.get(id),
  };
}
