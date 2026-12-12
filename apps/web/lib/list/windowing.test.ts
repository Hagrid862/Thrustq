import type { IssueStatus } from '@thrustq/shared';
import { describe, expect, it } from 'vitest';
import type { IssueGroup } from '../store';
import { buildItems, COLLAPSED_AT_START, layoutItems, listHeight, visibleRange } from './windowing';

const groups: IssueGroup[] = [
  { status: 'in_progress', issueIds: ['a', 'b'] },
  { status: 'todo', issueIds: [] },
  { status: 'done', issueIds: ['c'] },
];
const none = new Set<IssueStatus>();

describe('buildItems', () => {
  it('lists each header followed by the rows of its open group', () => {
    const items = buildItems(groups, none);
    expect(items.map((item) => item.key)).toEqual([
      'header:in_progress',
      'row:a',
      'row:b',
      'header:todo',
      'header:done',
      'row:c',
    ]);
  });

  it('drops the rows of a collapsed group but keeps its header and count', () => {
    const items = buildItems(groups, new Set(['done']));
    expect(items.map((item) => item.key)).toEqual([
      'header:in_progress',
      'row:a',
      'row:b',
      'header:todo',
      'header:done',
    ]);
    expect(items.at(-1)).toMatchObject({ kind: 'header', status: 'done', count: 1, expanded: false });
  });

  it('hides empty groups only when asked to (a filtered list)', () => {
    expect(buildItems(groups, none).some((item) => item.key === 'header:todo')).toBe(true);
    expect(buildItems(groups, none, { hideEmpty: true }).some((item) => item.key === 'header:todo')).toBe(false);
  });

  it('starts with Done and Canceled collapsed', () => {
    expect([...COLLAPSED_AT_START]).toEqual(['done', 'canceled']);
  });
});

describe('layoutItems', () => {
  const heights = { header: 32, row: 36 };

  it('puts each item below the one before it and ends at the list height', () => {
    const layout = layoutItems(buildItems(groups, none), heights);
    expect(layout.offsets).toEqual([0, 32, 68, 104, 136, 168, 204]);
    expect(listHeight(layout)).toBe(204);
  });

  it('has no height for no items', () => {
    expect(listHeight(layoutItems([], heights))).toBe(0);
  });
});

describe('visibleRange', () => {
  // 1 header at 0, then 100 rows of 36.
  const layout = {
    offsets: [0, ...Array.from({ length: 101 }, (_, index) => 32 + index * 36)],
  };

  it('starts at the top with the items that fit the viewport', () => {
    expect(visibleRange(layout, 0, 360, 0)).toEqual({ start: 0, end: 11 });
  });

  it('starts at the item that holds the top edge', () => {
    // 32 + 36 * 4 = 176 is where the fifth row (index 5) starts; 180 is inside it.
    expect(visibleRange(layout, 180, 360, 0).start).toBe(5);
    expect(visibleRange(layout, 176, 360, 0).start).toBe(5);
  });

  it('widens both ends by the overscan, never past the list', () => {
    expect(visibleRange(layout, 1000, 1360, 72)).toEqual({ start: 25, end: 40 });
    expect(visibleRange(layout, 0, 360, 72).start).toBe(0);
    expect(visibleRange(layout, 3000, 5000, 100).end).toBe(101);
  });

  it('draws the last item when scrolled to the end', () => {
    expect(visibleRange(layout, 3600, 3960, 0)).toMatchObject({ end: 101 });
  });

  it('is empty for an empty list', () => {
    expect(visibleRange({ offsets: [0] }, 0, 800, 100)).toEqual({ start: 0, end: 0 });
  });
});
