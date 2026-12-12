/**
 * The arithmetic of the virtualized issue list (#190), apart from React so it can be tested without a layout engine.
 * The list is one flat sequence of items (a group header, then its rows when it is open) of two fixed heights, so the
 * top of every item is a prefix sum and the items in view are found by binary search.
 */
import type { IssueStatus } from '@thrustq/shared';
import type { IssueGroup } from '../store';

/** Done and Canceled start collapsed (F9). Remembering a choice is post-MVP (#41), so a visit starts here again. */
export const COLLAPSED_AT_START: readonly IssueStatus[] = ['done', 'canceled'];

export type ListItem =
  | { kind: 'header'; key: string; status: IssueStatus; count: number; expanded: boolean }
  | { kind: 'row'; key: string; status: IssueStatus; issueId: string };

/**
 * The groups as one sequence: each header, then the rows of an open group. `hideEmpty` drops groups with no issue,
 * which is what a filtered list does (components.md, "Groups").
 */
export function buildItems(
  groups: readonly IssueGroup[],
  collapsed: ReadonlySet<IssueStatus>,
  { hideEmpty = false }: { hideEmpty?: boolean } = {},
): ListItem[] {
  const items: ListItem[] = [];
  for (const group of groups) {
    if (hideEmpty && group.issueIds.length === 0) continue;
    const expanded = !collapsed.has(group.status);
    items.push({
      kind: 'header',
      key: `header:${group.status}`,
      status: group.status,
      count: group.issueIds.length,
      expanded,
    });
    if (!expanded) continue;
    for (const issueId of group.issueIds) {
      items.push({ kind: 'row', key: `row:${issueId}`, status: group.status, issueId });
    }
  }
  return items;
}

export type ItemHeights = { header: number; row: number };

/** `offsets[i]` is where item `i` starts, in px from the top of the list; the last entry is the list's height. */
export type ListLayout = { offsets: readonly number[] };

export function layoutItems(items: readonly ListItem[], heights: ItemHeights): ListLayout {
  const offsets = new Array<number>(items.length + 1);
  let top = 0;
  for (let index = 0; index < items.length; index++) {
    offsets[index] = top;
    top += items[index]?.kind === 'header' ? heights.header : heights.row;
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
