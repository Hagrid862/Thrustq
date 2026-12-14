/**
 * The keyboard selection of a list or board, without any UI (accessibility.md, "Keyboard selection vs
 * focus"): one selected item, the position `J` / `K` and the arrows move and where `Enter`, `S`, `P`, `A`,
 * `L`, `I` act. A list is one column; a board is one per status. No wrapping at the ends, and no
 * multi-row or range selection (the docs define none).
 */

/** The item ids in visual order, one array per column. */
export type SelectionColumns = readonly (readonly string[])[];

export type Selection = { id: string; column: number; row: number };

export type SelectionMove = 'up' | 'down' | 'left' | 'right';

function at(columns: SelectionColumns, column: number, row: number): Selection | null {
  const items = columns[column];
  if (!items?.length) return null;
  const clamped = Math.max(0, Math.min(row, items.length - 1));
  return { id: items[clamped] as string, column, row: clamped };
}

export function findSelection(columns: SelectionColumns, id: string): Selection | null {
  for (const [column, items] of columns.entries()) {
    const row = items.indexOf(id);
    if (row >= 0) return { id, column, row };
  }
  return null;
}

/**
 * The selection after the items changed: the same item where it is now. When it is gone (done, moved,
 * filtered out) the item that took its place, else the nearest column's. `null` without items.
 */
export function reconcileSelection(columns: SelectionColumns, selection: Selection | null): Selection | null {
  if (!selection) return null;
  const found = findSelection(columns, selection.id);
  if (found) return found;
  for (let distance = 0; distance < Math.max(columns.length, selection.column + 1); distance++) {
    const near =
      at(columns, selection.column + distance, selection.row) ??
      at(columns, selection.column - distance, selection.row);
    if (near) return near;
  }
  return null;
}

/**
 * One step. From nothing, `up` selects the last item of the first column that has any, every other move its
 * first. Left and right skip empty columns and keep the row, or take the column's last item.
 */
export function moveSelection(
  columns: SelectionColumns,
  selection: Selection | null,
  move: SelectionMove,
): Selection | null {
  const current = reconcileSelection(columns, selection);
  if (!current) {
    const column = columns.findIndex((items) => items.length > 0);
    return at(columns, column, move === 'up' ? Number.MAX_SAFE_INTEGER : 0);
  }
  if (move === 'up' || move === 'down') return at(columns, current.column, current.row + (move === 'up' ? -1 : 1));
  const step = move === 'left' ? -1 : 1;
  for (let column = current.column + step; column >= 0 && column < columns.length; column += step) {
    const next = at(columns, column, current.row);
    if (next) return next;
  }
  return current;
}
