// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FilterField } from './model';
import { type IssueFiltersState, useIssueFilters } from './use-issue-filters';

vi.mock('next/navigation', async () => (await import('../testing/search-params')).navigationMock());

const ANA = '00000000-0000-4000-8000-0000000000a1';
const BUG = '00000000-0000-4000-8000-0000000000c3';
const FIELDS: readonly FilterField[] = ['status', 'priority', 'label', 'assignee'];

let state: IssueFiltersState;
function Probe() {
  state = useIssueFilters(FIELDS);
  return <output>{state.count}</output>;
}

const address = () => `${window.location.pathname}${window.location.search}${window.location.hash}`;
const go = (url: string) => window.history.replaceState(null, '', url);

describe('useIssueFilters', () => {
  beforeEach(() => go('/acme/project/WEB'));
  afterEach(cleanup);

  it('is empty on a plain address', () => {
    render(<Probe />);
    expect(state.active).toBe(false);
    expect(state.count).toBe(0);
    expect(state.filters.status).toEqual([]);
  });

  it('reads the filters of the address, as after a reload', () => {
    go(`/acme/project/WEB?status=todo,in_progress&label=${BUG}&priority=urgent`);
    render(<Probe />);
    expect(state.filters).toEqual({
      status: ['todo', 'in_progress'],
      priority: ['urgent'],
      label: [BUG],
      assignee: [],
      project: [],
    });
    expect(state.active).toBe(true);
    expect(state.count).toBe(4);
    expect(screen.getByRole('status').textContent).toBe('4');
  });

  it('ignores fields the page does not honour', () => {
    go(`/acme/project/WEB?project=${BUG}&status=todo`);
    render(<Probe />);
    expect(state.filters.project).toEqual([]);
    expect(state.count).toBe(1);
  });

  it('writes a change into the address without leaving the page or adding history', () => {
    render(<Probe />);
    const length = window.history.length;
    act(() => state.toggle('status', 'todo'));
    expect(address()).toBe('/acme/project/WEB?status=todo');
    expect(state.filters.status).toEqual(['todo']);
    expect(window.history.length).toBe(length);

    act(() => state.toggle('status', 'backlog'));
    expect(address()).toBe('/acme/project/WEB?status=backlog%2Ctodo');
    act(() => state.toggle('assignee', ANA));
    expect(state.count).toBe(3);
  });

  it('round-trips: what one page wrote, the next read gives back', () => {
    const first = render(<Probe />);
    act(() => state.toggle('status', 'done'));
    act(() => state.toggle('label', BUG));
    act(() => state.toggle('priority', 'low'));
    const written = state.filters;
    first.unmount();
    render(<Probe />);
    expect(state.filters).toEqual(written);
  });

  it('removes a value by toggling it again, and a whole field with clearField', () => {
    go('/acme/project/WEB?status=todo,done&priority=low');
    render(<Probe />);
    act(() => state.toggle('status', 'todo'));
    expect(address()).toBe('/acme/project/WEB?status=done&priority=low');
    act(() => state.clearField('status'));
    expect(address()).toBe('/acme/project/WEB?priority=low');
  });

  it('clears everything and leaves a plain address', () => {
    go('/acme/project/WEB?status=todo&priority=low');
    render(<Probe />);
    act(() => state.clear());
    expect(address()).toBe('/acme/project/WEB');
    expect(state.active).toBe(false);
  });

  it('keeps other parameters and the hash', () => {
    go('/acme/project/WEB?first-run=&status=done#top');
    render(<Probe />);
    act(() => state.toggle('priority', 'urgent'));
    expect(address()).toBe('/acme/project/WEB?first-run=&status=done&priority=urgent#top');
    act(() => state.clear());
    expect(address()).toBe('/acme/project/WEB?first-run=#top');
  });

  it('applies two changes in one tick, neither losing the other', () => {
    render(<Probe />);
    act(() => {
      state.toggle('status', 'todo');
      state.toggle('priority', 'high');
    });
    expect(address()).toBe('/acme/project/WEB?status=todo&priority=high');
  });

  it('keeps the same filters object while the address does not change', () => {
    go('/acme/project/WEB?status=todo');
    const { rerender } = render(<Probe />);
    const before = state.filters;
    rerender(<Probe />);
    expect(state.filters).toBe(before);
  });
});
