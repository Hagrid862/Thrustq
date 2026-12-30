/**
 * The arithmetic of the virtualized issue list (#190), apart from React so it can be tested without a layout engine.
 * The list is one flat sequence of items (a group header, then its rows when it is open) of two fixed heights, so the
 * top of every item is a prefix sum and the items in view are found by binary search.
 */
import type { DisplayGroup } from '../display/groups';
import { itemKey } from '../display/groups';

export type ListItem =
  | { kind: 'header'; key: string; group: DisplayGroup; count: number; expanded: boolean }
  | { kind: 'row'; key: string; itemKey: string; issueId: string };

/**
 * The groups as one sequence: each header, then the rows of an open group. `collapsed` holds group keys. An ungrouped
 * list has no header, so nothing closes it. Which empty groups there are is the selector's choice (`selectDisplayGroups`).
 */
export function buildItems(groups: readonly DisplayGroup[], collapsed: ReadonlySet<string>): ListItem[] {
  const items: ListItem[] = [];
  for (const group of groups) {
    if (group.grouping !== 'none') {
      const expanded = !collapsed.has(group.key);
      items.push({ kind: 'header', key: `header:${group.key}`, group, count: group.issueIds.length, expanded });
      if (!expanded) continue;
    }
    for (const issueId of group.issueIds) {
      const key = itemKey(group, issueId);
      items.push({ kind: 'row', key: `row:${key}`, itemKey: key, issueId });
    }
  }
  return items;
}

export type ItemHeights = {
  header: number;
  row: number;
  /** The room between groups: above every header but the first, and under one that has rows open below it. */
  gap?: number;
};

/** The room a header keeps above and below it (`ItemHeights.gap`), in px of the gap: what it is drawn with. */
export function headerRoom(
  item: Extract<ListItem, { kind: 'header' }>,
  index: number,
): { top: boolean; bottom: boolean } {
  return { top: index > 0, bottom: item.expanded && item.count > 0 };
}

/** `offsets[i]` is where item `i` starts, in px from the top of the list; the last entry is the list's height. */
export type ListLayout = { offsets: readonly number[] };

export function layoutItems(items: readonly ListItem[], heights: ItemHeights): ListLayout {
  const offsets = new Array<number>(items.length + 1);
  let top = 0;
  for (let index = 0; index < items.length; index++) {
    offsets[index] = top;
    const item = items[index];
    if (item?.kind !== 'header') {
      top += heights.row;
      continue;
    }
    const room = headerRoom(item, index);
    top += heights.header + (heights.gap ?? 0) * (Number(room.top) + Number(room.bottom));
  }
  offsets[items.length] = top;
  return { offsets };
}

export function listHeight(layout: ListLayout): number {
  return layout.offsets[layout.offsets.length - 1] ?? 0;
}

export type ItemRange = { start: number; end: number };

/** The first index in `[0, count]` whose offset is at least `value`. */
function firstAtOrAfter(offsets: readonly number[], count: number, value: number): number {
  let low = 0;
  let high = count;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if ((offsets[mid] as number) < value) low = mid + 1;
    else high = mid;
  }
  return low;
}

/**
 * The items to draw (`start` up to but not including `end`) for the part of the list from `from` to `to` px, widened
 * by `overscan` px on each side so a quick scroll doesn't show a blank edge.
 */
export function visibleRange(layout: ListLayout, from: number, to: number, overscan: number): ItemRange {
  const count = layout.offsets.length - 1;
  if (count <= 0) return { start: 0, end: 0 };
  const top = from - overscan;
  const bottom = to + overscan;
  // The item that holds `top` starts at or before it, so it is the one before the first start after it.
  const start = Math.max(0, firstAtOrAfter(layout.offsets, count, top + 1) - 1);
  const end = Math.min(count, firstAtOrAfter(layout.offsets, count, bottom));
  return { start: Math.min(start, count), end: Math.max(end, Math.min(start + 1, count)) };
}

export function sameRange(a: ItemRange, b: ItemRange): boolean {
  return a.start === b.start && a.end === b.end;
}

/**
 * What to draw: the slice, plus the pinned item (the keyboard-selected row) when it lies outside the slice, so it keeps
 * its DOM node and its focus while the person scrolls away, and a quick `J` after that finds it where it was. Runs of
 * items in order, each as `[start, end)`; a gap between two runs is filled with a spacer of the height they skip.
 */
export function drawnRuns(range: ItemRange, count: number, pinned: number | null): ItemRange[] {
  const start = Math.min(range.start, count);
  const end = Math.min(range.end, count);
  const slice = { start, end };
  if (pinned === null || pinned < 0 || pinned >= count || (pinned >= start && pinned < end)) return [slice];
  const run = { start: pinned, end: pinned + 1 };
  if (pinned + 1 === start) return [{ start: pinned, end }];
  if (pinned === end) return [{ start, end: pinned + 1 }];
  return pinned < start ? [run, slice] : [slice, run];
}

/** Where item `index` starts, with the one past the last as the list's height. */
export function offsetAt(layout: ListLayout, index: number): number {
  return layout.offsets[Math.max(0, Math.min(index, layout.offsets.length - 1))] ?? 0;
}

/** The index of the row `key` (`itemKey`), or `null` when it isn't in the list (a collapsed group, a filter). */
export function indexOfRow(items: readonly ListItem[], key: string | null): number | null {
  if (key === null) return null;
  const index = items.findIndex((item) => item.kind === 'row' && item.itemKey === key);
  return index < 0 ? null : index;
}
