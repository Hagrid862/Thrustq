import { describe, expect, it } from 'vitest';
import { findSelection, moveSelection, reconcileSelection, type Selection, type SelectionColumns } from './selection';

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
