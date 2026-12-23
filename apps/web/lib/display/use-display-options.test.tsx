// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { DEFAULT_DISPLAY_OPTIONS, type DisplayOptions } from '@thrustq/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { visibleProperties } from './options';
import { useDisplayOptions } from './use-display-options';

const byTitle: DisplayOptions = { ...DEFAULT_DISPLAY_OPTIONS, order_by: 'title' };

describe('useDisplayOptions', () => {
  afterEach(() => {
    cleanup();
    window.localStorage.clear();
  });

  it('remembers a change in this browser and forgets it when it matches the start again', () => {
    const { result } = renderHook(() => useDisplayOptions('project:1'));
    expect(result.current.changed).toBe(false);
    act(() => result.current.update({ group_by: 'priority' }));
    expect(result.current.options.group_by).toBe('priority');
    expect(result.current.changed).toBe(true);
    expect(window.localStorage.getItem('thrustq:display:project:1')).toContain('priority');
    act(() => result.current.update({ group_by: 'status' }));
    expect(result.current.changed).toBe(false);
    expect(window.localStorage.getItem('thrustq:display:project:1')).toBeNull();
  });

  it('starts from a view’s own options and resets to them', () => {
    const { result } = renderHook(() => useDisplayOptions('view:1', byTitle));
    expect(result.current.options.order_by).toBe('title');
    act(() => {
      result.current.update({ reverse: true });
      result.current.update({ show_completed: false });
    });
    expect(result.current.options).toMatchObject({ order_by: 'title', reverse: true, show_completed: false });
    act(() => result.current.reset());
    expect(result.current.options).toEqual(byTitle);
  });

  it('reads a broken entry as none', () => {
    window.localStorage.setItem('thrustq:display:team:1', '{"version":9}');
    const { result } = renderHook(() => useDisplayOptions('team:1'));
    expect(result.current.options).toEqual(DEFAULT_DISPLAY_OPTIONS);
  });
});

describe('visibleProperties', () => {
  it('keeps what rows and cards showed before there were options, until the person says otherwise', () => {
    const list = visibleProperties(DEFAULT_DISPLAY_OPTIONS, { kind: 'mine', layout: 'list', grouping: 'status' });
    expect(list).toMatchObject({ project: true, assignee: false, status: true, created: true, due_date: false });
    const board = visibleProperties(DEFAULT_DISPLAY_OPTIONS, { kind: 'team', layout: 'board', grouping: 'status' });
    expect(board).toMatchObject({ project: false, assignee: true, status: false, due_date: true, created: false });
    const chosen = { ...DEFAULT_DISPLAY_OPTIONS, properties: { labels: false, cycle: true } };
    expect(visibleProperties(chosen, { kind: 'team', layout: 'list', grouping: 'status' })).toMatchObject({
      labels: false,
      cycle: true,
    });
  });
});
