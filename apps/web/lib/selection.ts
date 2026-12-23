/**
 * The keyboard selection of a list or board, without any UI (accessibility.md, "Keyboard selection vs
 * focus"): one selected item, the position `J` / `K` and the arrows move and where `Enter`, `S`, `P`, `A`,
 * `L`, `I` act. A list is one column; a board is one per status. No wrapping at the ends.
 *
 * Bulk edit (#453, P16) adds a second thing on top of the position: the **marked** items, a set the person builds
 * with `X`, `Shift+J` / `Shift+K`, `Shift+click` and `⌘A`. The helpers for it are at the end of this file.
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
 * What an item stands for, where several items can stand for one thing: an issue grouped by label has a row under each
 * of its labels (`issueOfItemKey`). An item that is gone hands over to another of the same thing.
 */
export type ThingOf = (id: string) => string;

/** The first item that stands for the same thing as `id`. */
export function sameThing(columns: SelectionColumns, id: string, thingOf: ThingOf): Selection | null {
  const thing = thingOf(id);
  for (const [column, items] of columns.entries()) {
    const row = items.findIndex((item) => thingOf(item) === thing);
    if (row >= 0) return { id: items[row] as string, column, row };
  }
  return null;
}

/**
 * The selection after the items changed: the same item where it is now. When it is gone, another item of the same thing
 * (`thingOf`), and with none (done, moved, filtered out) the item that took its place, else the nearest column's.
 * `null` without items.
 */
export function reconcileSelection(
  columns: SelectionColumns,
  selection: Selection | null,
  thingOf?: ThingOf,
): Selection | null {
  if (!selection) return null;
  const found = findSelection(columns, selection.id) ?? (thingOf && sameThing(columns, selection.id, thingOf));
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

/** Every item id in reading order: the first column top to bottom, then the next. */
export function flattenColumns(columns: SelectionColumns): string[] {
  return columns.flat();
}

/**
 * The ids from `from` to `to`, both included, in reading order, whichever comes first. Only `to` when `from` is not
 * among the items (it left the list). `[]` when `to` isn't.
 */
export function rangeBetween(columns: SelectionColumns, from: string | null, to: string): string[] {
  const all = flattenColumns(columns);
  const end = all.indexOf(to);
  if (end < 0) return [];
  const start = from === null ? -1 : all.indexOf(from);
  if (start < 0) return [to];
  return all.slice(Math.min(start, end), Math.max(start, end) + 1);
}

/**
 * The marked ids that are still items: a marked issue that left the list (done into a collapsed group, filtered out,
 * deleted) is not marked invisibly. A mark whose item is gone while another of the same thing is there (`thingOf`) moves
 * to it. The same set when nothing left, so a state compare is `===`.
 */
export function pruneMarked(
  columns: SelectionColumns,
  marked: ReadonlySet<string>,
  thingOf?: ThingOf,
): ReadonlySet<string> {
  if (marked.size === 0) return marked;
  const items = flattenColumns(columns);
  const present = new Set(items);
  if ([...marked].every((id) => present.has(id))) return marked;
  const others = new Map<string, string>();
  if (thingOf) {
    for (const item of items) {
      const thing = thingOf(item);
      if (!others.has(thing)) others.set(thing, item);
    }
  }
  return new Set([...marked].flatMap((id) => (present.has(id) ? id : (others.get(thingOf?.(id) ?? id) ?? []))));
}
