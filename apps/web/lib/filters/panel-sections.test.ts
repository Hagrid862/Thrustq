// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_COLLAPSED,
  parseCollapsed,
  resetCollapsedForTests,
  serializeCollapsed,
  useCollapsedSections,
} from './panel-sections';

describe('parseCollapsed', () => {
  it('starts with Status and Label expanded and the rest collapsed', () => {
    expect(DEFAULT_COLLAPSED).toEqual([
      'priority',
      'assignee',
      'creator',
      'project',
      'cycle',
      'due_date',
      'created',
      'updated',
      'team',
      'milestone',
      'parent',
      'relation',
      'team_status',
      'estimate',
      'subscriber',
      'content',
      'completed',
      'sla',
    ]);
    expect(parseCollapsed(null)).toEqual(DEFAULT_COLLAPSED);
    expect(parseCollapsed('')).toEqual(DEFAULT_COLLAPSED);
  });

  const added = [
    'team',
    'milestone',
    'parent',
    'relation',
    'team_status',
    'estimate',
    'subscriber',
    'content',
    'completed',
    'sla',
  ];

  it('reads what was stored, in the panel’s order', () => {
    expect(parseCollapsed('{"collapsed":["label","status"]}')).toEqual(['status', 'label', ...added]);
    expect(parseCollapsed('{"collapsed":[]}')).toEqual(added);
  });

  it('keeps the sections added later collapsed until one is opened', () => {
    expect(parseCollapsed('{"collapsed":[],"open":["team","relation"]}')).toEqual(
      added.filter((field) => field !== 'team' && field !== 'relation'),
    );
  });

  it('reads the plain list of before the new sections, and starts the new sections collapsed', () => {
    expect(parseCollapsed('["label","status"]')).toEqual([
      'status',
      'label',
      'creator',
      'cycle',
      'due_date',
      'created',
      'updated',
      ...added,
    ]);
    expect(parseCollapsed('[]')).toEqual(['creator', 'cycle', 'due_date', 'created', 'updated', ...added]);
  });

  it('falls back to the default for text this build does not understand', () => {
    expect(parseCollapsed('{')).toEqual(DEFAULT_COLLAPSED);
    expect(parseCollapsed('{"status":true}')).toEqual(DEFAULT_COLLAPSED);
    expect(parseCollapsed('"status"')).toEqual(DEFAULT_COLLAPSED);
    expect(parseCollapsed('{"collapsed":"status"}')).toEqual(DEFAULT_COLLAPSED);
    expect(parseCollapsed('null')).toEqual(DEFAULT_COLLAPSED);
  });

  it('ignores fields that no longer exist', () => {
    expect(parseCollapsed('{"collapsed":["status","colour"]}')).toEqual(['status', ...added]);
  });

  it('round-trips', () => {
    expect(parseCollapsed(serializeCollapsed(['project', 'status']))).toEqual(['status', 'project']);
  });
});

describe('useCollapsedSections', () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetCollapsedForTests();
  });
  afterEach(cleanup);

  it('reads the default, then folds a section and remembers it in this browser', () => {
    const { result, unmount } = renderHook(() => useCollapsedSections());
    expect(result.current.isCollapsed('status')).toBe(false);
    expect(result.current.isCollapsed('priority')).toBe(true);
    act(() => result.current.toggle('status'));
    act(() => result.current.toggle('priority'));
    expect(result.current.isCollapsed('status')).toBe(true);
    expect(result.current.isCollapsed('priority')).toBe(false);
    unmount();
    // A new page load reads the same from storage.
    const again = renderHook(() => useCollapsedSections());
    expect(again.result.current.isCollapsed('status')).toBe(true);
    expect(again.result.current.isCollapsed('priority')).toBe(false);
    expect(window.localStorage.getItem('thrustq:filter-sections')).toBe(
      '{"collapsed":["status","assignee","creator","project","cycle","due_date","created","updated","team","milestone","parent","relation","team_status","estimate","subscriber","content","completed","sla"]}',
    );
  });

  it('keeps folding for the rest of the page when storage cannot be written', () => {
    const set = window.Storage.prototype.setItem;
    window.Storage.prototype.setItem = () => {
      throw new Error('full');
    };
    try {
      const { result } = renderHook(() => useCollapsedSections());
      act(() => result.current.toggle('label'));
      expect(result.current.isCollapsed('label')).toBe(true);
    } finally {
      window.Storage.prototype.setItem = set;
    }
  });
});
