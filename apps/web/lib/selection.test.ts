import { describe, expect, it } from 'vitest';
import {
  findSelection,
  flattenColumns,
  moveSelection,
  pruneMarked,
  rangeBetween,
  reconcileSelection,
  type Selection,
  type SelectionColumns,
} from './selection';

const list: SelectionColumns = [['a', 'b', 'c']];
const board: SelectionColumns = [['a', 'b', 'c'], [], ['d'], ['e', 'f']];
const at = (columns: SelectionColumns, id: string) => findSelection(columns, id) as Selection;

describe('moving the selection', () => {
  it('starts at the first item, or the last one going up', () => {
    expect(moveSelection(list, null, 'down')?.id).toBe('a');
    expect(moveSelection(list, null, 'up')?.id).toBe('c');
    expect(moveSelection([[], ['d']], null, 'right')?.id).toBe('d');
    expect(moveSelection([[], []], null, 'down')).toBeNull();
  });

  it('steps up and down and stops at the ends', () => {
    expect(moveSelection(list, at(list, 'a'), 'down')?.id).toBe('b');
    expect(moveSelection(list, at(list, 'b'), 'up')?.id).toBe('a');
    expect(moveSelection(list, at(list, 'a'), 'up')?.id).toBe('a');
    expect(moveSelection(list, at(list, 'c'), 'down')?.id).toBe('c');
  });

  it('crosses columns, skipping empty ones and keeping the row where there is one', () => {
    expect(moveSelection(board, at(board, 'c'), 'right')?.id).toBe('d');
    expect(moveSelection(board, at(board, 'd'), 'right')?.id).toBe('e');
    expect(moveSelection(board, at(board, 'f'), 'left')?.id).toBe('d');
    expect(moveSelection(board, at(board, 'd'), 'left')?.id).toBe('a');
    expect(moveSelection(board, at(board, 'b'), 'left')?.id).toBe('b');
  });
});

describe('when the items change', () => {
  it('follows the selected item', () => {
    expect(reconcileSelection([['b'], ['a']], at(list, 'a'))).toEqual({ id: 'a', column: 1, row: 0 });
  });

  it('hands over to the item that took its place', () => {
    expect(reconcileSelection([['a', 'c']], at(list, 'b'))?.id).toBe('c');
    expect(reconcileSelection([['a', 'b']], at(list, 'c'))?.id).toBe('b');
  });

  it('takes the nearest column when its own emptied', () => {
    expect(reconcileSelection([['a'], [], []], { id: 'd', column: 2, row: 0 })?.id).toBe('a');
    expect(reconcileSelection([['a']], { id: 'e', column: 3, row: 1 })?.id).toBe('a');
  });

  it('selects nothing without items or without a selection', () => {
    expect(reconcileSelection([[]], at(list, 'a'))).toBeNull();
    expect(reconcileSelection(list, null)).toBeNull();
  });
});

describe('marking items (bulk edit)', () => {
  it('reads a board in reading order: a column top to bottom, then the next', () => {
    expect(flattenColumns(board)).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
  });

  it('takes the range between two items, whichever comes first', () => {
    expect(rangeBetween(list, 'a', 'c')).toEqual(['a', 'b', 'c']);
    expect(rangeBetween(list, 'c', 'b')).toEqual(['b', 'c']);
    expect(rangeBetween(board, 'b', 'e')).toEqual(['b', 'c', 'd', 'e']);
  });

  it('takes the item alone when there is no start, or the start left the list', () => {
    expect(rangeBetween(list, null, 'b')).toEqual(['b']);
    expect(rangeBetween(list, 'gone', 'b')).toEqual(['b']);
    expect(rangeBetween(list, 'a', 'gone')).toEqual([]);
  });

  it('drops the marked items that left the list, and keeps the same set when none did', () => {
    const marked = new Set(['a', 'c']);
    expect(pruneMarked(list, marked)).toBe(marked);
    expect([...pruneMarked([['a', 'b']], marked)]).toEqual(['a']);
    expect(pruneMarked([[]], marked).size).toBe(0);
  });
});

describe('several items of one thing (#694)', () => {
  // As under label grouping: `<group>~<issue>`.
  const thingOf = (id: string) => id.slice(id.lastIndexOf('~') + 1);
  const before: SelectionColumns = [['none~1', 'none~2']];
  const after: SelectionColumns = [['bug~1', 'none~2']];

  it('keeps the selection and the mark on the thing when its item moves to another group', () => {
    expect(reconcileSelection(after, at(before, 'none~1'), thingOf)?.id).toBe('bug~1');
    expect([...pruneMarked(after, new Set(['none~1', 'none~2']), thingOf)]).toEqual(['bug~1', 'none~2']);
  });

  it('hands over to a neighbor, and drops the mark, when nothing of the thing is left', () => {
    const left: SelectionColumns = [['none~2']];
    expect(reconcileSelection(left, at(before, 'none~1'), thingOf)?.id).toBe('none~2');
    expect([...pruneMarked(left, new Set(['none~1']), thingOf)]).toEqual([]);
  });
});
