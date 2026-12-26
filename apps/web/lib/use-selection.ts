'use client';

import {
  type FocusEvent,
  type MouseEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { contentId } from '../components/app-shell';
import { announce } from './announce';
import { hasMovedAway, restoreLostFocus } from './focus';
import { clearGroupMemory } from './list/group-memory';
import {
  findSelection,
  flattenColumns,
  moveSelection,
  pruneMarked,
  rangeBetween,
  reconcileSelection,
  type Selection,
  type SelectionColumns,
  type SelectionMove,
  type ThingOf,
} from './selection';
import { useEscape, useShortcut } from './shortcuts/hooks';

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
  /**
   * Bulk edit (#453, P16): the person can mark several items (`X`, `Shift+J` / `Shift+K`, `Shift+click`, `⌘A`, `Esc`
   * clears). `false` (phone web) keeps one selection and binds none of those keys.
   */
  multi?: boolean;
  /** How many things the marked ids are, for the count that is said: several rows can be one issue (#694). */
  countMarked?: (ids: ReadonlySet<string>) => number;
  /** What an item stands for, where several rows can be one issue (#694): the selection and the marks follow it. */
  thingOf?: ThingOf;
};

const NO_MARKS: ReadonlySet<string> = new Set();

/** What a row or card spreads: the roving tab stop, the marks the styles read and the focus handlers. Stable while nothing changes. */
export type SelectionItemProps = {
  ref: (element: HTMLElement | null) => (() => void) | undefined;
  tabIndex: 0 | -1;
  'data-selection-item': '';
  'data-selected': '' | undefined;
  /** Bulk edit: the item is one of the marked ones. */
  'data-marked': '' | undefined;
  onFocus: () => void;
  onBlur: (event?: FocusEvent) => void;
  /** `Shift+click` marks the range from the last marked item and takes the click from the item's link. */
  onClickCapture: (event: MouseEvent<HTMLElement>) => void;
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
export function useSelection({
  kind,
  columns,
  onOpen,
  memoryKey,
  enabled = true,
  multi = false,
  countMarked,
  thingOf,
}: Options) {
  const remembered = () => (memoryKey ? (memory.get(memoryKey) ?? null) : null);
  const [state, setState] = useState(() => ({ key: memoryKey, selection: remembered() }));
  const stored = state.key === memoryKey ? state.selection : remembered();
  const selection = reconcileSelection(columns, stored, thingOf);
  const selectedId = selection?.id ?? null;
  const tabStop = selectedId ?? columns.find((items) => items.length > 0)?.[0];

  // The marked items (bulk edit), kept while this list or board is on screen; they don't come back with `Esc` from an issue.
  const [marks, setMarks] = useState<{ key: string | undefined; ids: ReadonlySet<string>; anchor: string | null }>(
    () => ({ key: memoryKey, ids: NO_MARKS, anchor: null }),
  );
  const current = marks.key === memoryKey ? marks : { key: memoryKey, ids: NO_MARKS, anchor: null };
  const marked = useMemo(
    () => (multi ? pruneMarked(columns, current.ids, thingOf) : NO_MARKS),
    [multi, columns, current.ids, thingOf],
  );
  const markedIds = useMemo(
    () => (marked.size === 0 ? [] : flattenColumns(columns).filter((id) => marked.has(id))),
    [marked, columns],
  );

  const elements = useRef(new Map<string, HTMLElement>());
  const hasFocus = useRef(false);
  const restoreFocus = useRef(stored !== null);
  const pendingFocus = useRef<string | null>(null);
  /** The item that had focus last, and on which page: it is still "held" while a menu or picker of it has focus. */
  const held = useRef<{ id: string; address: string } | null>(null);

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

  // An item that left (done into a closed group, filtered out) is no longer marked: the state follows what is shown.
  useEffect(() => {
    if (marked !== current.ids) setMarks({ key: memoryKey, ids: marked, anchor: current.anchor });
  });

  // The count is said when it changes: the bar shows it, a screen reader needs it said (accessibility.md).
  const announced = useRef(0);
  const count = countMarked ? countMarked(marked) : marked.size;
  useEffect(() => {
    const before = announced.current;
    announced.current = count;
    if (count === before) return;
    announce(count === 0 ? 'Selection cleared' : `${count} selected`);
  }, [count]);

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

  const mark = (ids: readonly string[], anchor: string | null = current.anchor) => {
    const next = new Set(marked);
    for (const id of ids) next.add(id);
    setMarks({ key: memoryKey, ids: next, anchor });
  };

  /** `X`: the selected item joins the marked ones, or leaves them. */
  const toggleMark = () => {
    if (!selectedId) return false;
    const next = new Set(marked);
    if (!next.delete(selectedId)) next.add(selectedId);
    setMarks({ key: memoryKey, ids: next, anchor: selectedId });
    return true;
  };

  /** `Shift+J` / `Shift+K`: marks the selected item and the one the move reaches. At an end it marks the item alone. */
  const extend = (direction: 'up' | 'down') => {
    const next = moveSelection(columns, selection, direction);
    if (!next) return false;
    mark(selectedId ? [selectedId, next.id] : [next.id], next.id);
    store(next);
    focusItem(next.id);
    return true;
  };

  /** `⌘A`: every item drawn in the list or on the board, the closed groups' not included. */
  const markAll = () => {
    const all = flattenColumns(columns);
    if (all.length === 0) return false;
    setMarks({ key: memoryKey, ids: new Set(all), anchor: current.anchor });
    // The pickers and `Enter` need a row to hang from: with none selected, the first takes it.
    if (!selectedId) {
      const first = moveSelection(columns, null, 'down');
      if (first) {
        store(first);
        focusItem(first.id);
      }
    }
    return true;
  };

  const clearMarks = () => {
    if (marked.size === 0) return false;
    // The bar leaves with the marks, and the button or `Esc` on it would leave focus nowhere.
    if (document.activeElement?.closest('[data-bulk-bar]') && selectedId) focusItem(selectedId);
    setMarks({ key: memoryKey, ids: NO_MARKS, anchor: null });
    return true;
  };

  /** `Shift+click` on an item: marks from the last marked one (or the selected one) to it, and selects it. */
  const markRangeTo = (id: string) => {
    const from = current.anchor !== null && marked.has(current.anchor) ? current.anchor : selectedId;
    mark(rangeBetween(columns, from, id), id);
    select(id);
    focusItem(id);
  };

  /** A row's checkbox: that item joins or leaves the marked ones, or with `Shift` the range up to it joins them. */
  const checkItem = (id: string, range: boolean) => {
    if (range) return markRangeTo(id);
    const next = new Set(marked);
    if (!next.delete(id)) next.add(id);
    setMarks({ key: memoryKey, ids: next, anchor: id });
    select(id);
    focusItem(id);
  };

  const list = enabled && kind === 'list';
  const board = enabled && kind === 'board';
  const bulkList = list && multi;
  const bulkBoard = board && multi;
  useShortcut('list.next', () => move('down'), { enabled: list });
  useShortcut('list.previous', () => move('up'), { enabled: list });
  useShortcut('list.open', open, { enabled: list });
  useShortcut('board.down', () => move('down'), { enabled: board });
  useShortcut('board.up', () => move('up'), { enabled: board });
  useShortcut('board.left', () => move('left'), { enabled: board });
  useShortcut('board.right', () => move('right'), { enabled: board });
  useShortcut('board.open', open, { enabled: board });
  useShortcut('list.mark', toggleMark, { enabled: bulkList });
  useShortcut('list.extend-down', () => extend('down'), { enabled: bulkList });
  useShortcut('list.extend-up', () => extend('up'), { enabled: bulkList });
  useShortcut('list.select-all', markAll, { enabled: bulkList });
  useShortcut('board.mark', toggleMark, { enabled: bulkBoard });
  useShortcut('board.extend-down', () => extend('down'), { enabled: bulkBoard });
  useShortcut('board.extend-up', () => extend('up'), { enabled: bulkBoard });
  useShortcut('board.select-all', markAll, { enabled: bulkBoard });
  // `Esc` clears the marked items before it does anything else of the page's (a layer: newest first).
  useEscape(clearMarks, { enabled: multi && enabled && marked.size > 0, level: 'layer' });

  // The same functions for the life of the hook, reaching the current render's through a ref.
  const latest = useRef({ select, markRangeTo, checkItem, multi, selectedId });
  useLayoutEffect(() => {
    latest.current = { select, markRangeTo, checkItem, multi, selectedId };
  });
  const check = useCallback((id: string, range: boolean) => latest.current.checkItem(id, range), []);
  /**
   * The held item left the page (into a closed group, another column, out of the filters) while focus was on it, or in a
   * menu or picker that will try to give it back to the node that is gone. Once that is over, focus goes to the selected
   * item, which is the neighbour or the same card in its new place; with none left, to the page's content.
   */
  const restoreHeld = useRef((address: string) =>
    restoreLostFocus(() => {
      // Left for another page: focus is that page's business.
      if (window.location.href !== address) return;
      const id = latest.current.selectedId;
      const element = id === null ? undefined : elements.current.get(id);
      (element ?? document.getElementById(contentId))?.focus();
    }),
  ).current;
  const handlers = useRef(new Map<string, Pick<SelectionItemProps, 'ref' | 'onFocus' | 'onClickCapture'>>());
  const cached = useRef(new Map<string, { key: string; props: SelectionItemProps }>());
  const onBlur = useRef((event?: FocusEvent) => {
    hasFocus.current = false;
    // Gone elsewhere, blank space too: the item no longer holds focus, and nothing that happens to it moves focus.
    if (event && hasMovedAway(event, event.currentTarget)) held.current = null;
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
            const active = document.activeElement;
            if (active === element) restoreFocus.current = true;
            const holder = held.current;
            if (
              holder?.id === id &&
              (active === element || active === document.body || active?.closest('[role="dialog"], [role="menu"]'))
            ) {
              restoreHeld(holder.address);
            }
            elements.current.delete(id);
            handlers.current.delete(id);
            cached.current.delete(id);
          };
        },
        onFocus: () => {
          hasFocus.current = true;
          held.current = { id, address: window.location.href };
          latest.current.select(id);
        },
        onClickCapture: (event) => {
          // Only the plain `Shift+click` on the item itself: a cell's button, a modified click (a new tab) and a
          // phone keep what they do.
          if (!latest.current.multi || !event.shiftKey || event.metaKey || event.ctrlKey || event.altKey) return;
          // A click in a picker's popup bubbles through the React tree too (a portal), but is not on this row.
          if (!event.currentTarget.contains(event.target as Node)) return;
          if ((event.target as Element).closest('button, input, [role="combobox"]')) return;
          event.preventDefault();
          event.stopPropagation();
          latest.current.markRangeTo(id);
        },
      };
      handlers.current.set(id, handler);
    }
    return handler;
  };

  const itemProps = (id: string): SelectionItemProps => {
    const tabIndex = id === tabStop ? 0 : -1;
    const isSelected = id === selectedId;
    const isMarked = marked.has(id);
    const key = `${tabIndex}${isSelected}${isMarked}`;
    const known = cached.current.get(id);
    if (known?.key === key) return known.props;
    const props: SelectionItemProps = {
      ...handlersOf(id),
      onBlur,
      tabIndex,
      'data-selection-item': '',
      'data-selected': isSelected ? '' : undefined,
      'data-marked': isMarked ? '' : undefined,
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
    /** Bulk edit: the marked ids in reading order, and the same as a set. Empty without `multi`. */
    markedIds,
    marked,
    clearMarks,
    select,
    move,
    itemProps,
    /** Bulk edit: a click on an item's checkbox. Stable. */
    check,
    /** Whether a row or card with this key is there, drawn or not. */
    has: (id: string) => findSelection(columns, id) !== null,
    focusSelected,
    keepFocus,
    elementOf: (id: string) => elements.current.get(id),
  };
}
