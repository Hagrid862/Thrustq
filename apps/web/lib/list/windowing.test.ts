import { describe, expect, it } from 'vitest';
import type { DisplayGroup } from '../display/groups';
import { buildItems, drawnRuns, indexOfRow, layoutItems, listHeight, offsetAt, visibleRange } from './windowing';

const group = (status: string, issueIds: string[]): DisplayGroup => ({
  key: `status:${status}`,
  grouping: 'status',
  value: status,
  issueIds,
});
const groups = [group('in_progress', ['a', 'b']), group('todo', []), group('done', ['c'])];
const none = new Set<string>();

describe('buildItems', () => {
  it('lists each header followed by the rows of its open group', () => {
    const items = buildItems(groups, none);
    expect(items.map((item) => item.key)).toEqual([
      'header:status:in_progress',
      'row:a',
      'row:b',
      'header:status:todo',
      'header:status:done',
      'row:c',
    ]);
  });

  it('drops the rows of a collapsed group but keeps its header and count', () => {
    const items = buildItems(groups, new Set(['status:done']));
    expect(items.map((item) => item.key)).toEqual([
      'header:status:in_progress',
      'row:a',
      'row:b',
      'header:status:todo',
      'header:status:done',
    ]);
    expect(items.at(-1)).toMatchObject({ kind: 'header', count: 1, expanded: false });
  });

  it('gives an issue a row of its own in each label it is under', () => {
    const labelled = (value: string): DisplayGroup => ({
      key: `label:${value}`,
      grouping: 'label',
      value,
      issueIds: ['a'],
    });
    const rows = buildItems([labelled('x'), labelled('y')], none).filter((item) => item.kind === 'row');
    expect(rows.map((row) => row.itemKey)).toEqual(['label:x~a', 'label:y~a']);
    expect(rows.map((row) => row.issueId)).toEqual(['a', 'a']);
  });

  it('has no header for an ungrouped list', () => {
    const ungrouped: DisplayGroup = { key: 'none', grouping: 'none', value: null, issueIds: ['a', 'b'] };
    expect(buildItems([ungrouped], new Set(['none'])).map((item) => item.key)).toEqual(['row:a', 'row:b']);
  });
});

describe('layoutItems', () => {
  const heights = { header: 32, row: 36 };

  it('puts each item below the one before it and ends at the list height', () => {
    const layout = layoutItems(buildItems(groups, none), heights);
    expect(layout.offsets).toEqual([0, 32, 68, 104, 136, 168, 204]);
    expect(listHeight(layout)).toBe(204);
  });

  it('keeps a gap above every header but the first, and under one that has rows below it', () => {
    const layout = layoutItems(buildItems(groups, none), { ...heights, gap: 4 });
    // In progress (open, two rows), Todo (empty), Done (one row).
    expect(layout.offsets).toEqual([0, 36, 72, 108, 144, 184, 220]);
    const closed = layoutItems(buildItems(groups, new Set(['status:in_progress'])), { ...heights, gap: 4 });
    expect(closed.offsets).toEqual([0, 32, 68, 108, 144]);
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

describe('drawnRuns', () => {
  const range = { start: 10, end: 20 };

  it('draws the slice alone without a pinned item or with one inside it', () => {
    expect(drawnRuns(range, 100, null)).toEqual([range]);
    expect(drawnRuns(range, 100, 10)).toEqual([range]);
    expect(drawnRuns(range, 100, 19)).toEqual([range]);
  });

  it('keeps a pinned item above or below the slice as its own run, in order', () => {
    expect(drawnRuns(range, 100, 2)).toEqual([{ start: 2, end: 3 }, range]);
    expect(drawnRuns(range, 100, 60)).toEqual([range, { start: 60, end: 61 }]);
  });

  it('joins a pinned item that touches the slice', () => {
    expect(drawnRuns(range, 100, 9)).toEqual([{ start: 9, end: 20 }]);
    expect(drawnRuns(range, 100, 20)).toEqual([{ start: 10, end: 21 }]);
  });

  it('ignores a pinned item that is not in the list and clamps a slice past the end', () => {
    expect(drawnRuns(range, 100, 100)).toEqual([range]);
    expect(drawnRuns(range, 100, -1)).toEqual([range]);
    expect(drawnRuns({ start: 90, end: 140 }, 100, 3)).toEqual([
      { start: 3, end: 4 },
      { start: 90, end: 100 },
    ]);
  });
});

describe('indexOfRow and offsetAt', () => {
  const items = buildItems(groups, new Set(['status:done', 'status:canceled']));

  it('finds a drawn row, not one in a collapsed group, a header or nothing', () => {
    expect(indexOfRow(items, 'b')).toBe(2);
    expect(indexOfRow(items, 'c')).toBeNull();
    expect(indexOfRow(items, null)).toBeNull();
  });

  it('reads an offset, clamped to the list', () => {
    const layout = layoutItems(items, { header: 32, row: 36 });
    expect(offsetAt(layout, 2)).toBe(32 + 36);
    expect(offsetAt(layout, 99)).toBe(listHeight(layout));
    expect(offsetAt(layout, -3)).toBe(0);
  });
});
