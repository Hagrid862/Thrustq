// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type FilterField, filterOperator, filtersFromFields, filterValues, NO_LABEL } from './model';
import { type IssueFiltersState, resetViewAddress, useIssueFilters } from './use-issue-filters';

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
    expect(state.filters.conditions).toEqual([]);
  });

  it('reads the filters of the address, as after a reload', () => {
    go(`/acme/project/WEB?status=todo,in_progress&label=${BUG}&priority=urgent`);
    render(<Probe />);
    expect(state.filters).toEqual(
      filtersFromFields({ status: ['todo', 'in_progress'], priority: ['urgent'], label: [BUG] }),
    );
    expect(state.active).toBe(true);
    expect(state.count).toBe(4);
    expect(screen.getByRole('status').textContent).toBe('4');
  });

  it('ignores fields the page does not honour', () => {
    go(`/acme/project/WEB?project=${BUG}&status=todo`);
    render(<Probe />);
    expect(filterValues(state.filters, 'project')).toEqual([]);
    expect(state.count).toBe(1);
  });

  it('writes a change into the address without leaving the page or adding history', () => {
    render(<Probe />);
    const length = window.history.length;
    act(() => state.toggle('status', 'todo'));
    expect(address()).toBe('/acme/project/WEB?status=todo');
    expect(filterValues(state.filters, 'status')).toEqual(['todo']);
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

  it('reads a v2 address: operators and match any', () => {
    go(`/acme/project/WEB?f=status:nin:done&f=label:empty&match=any`);
    render(<Probe />);
    expect(state.filters.match).toBe('any');
    expect(state.filters.conditions).toEqual([
      { field: 'status', op: 'is_none_of', values: ['done'] },
      { field: 'label', op: 'is_empty' },
    ]);
    expect(state.count).toBe(2);
  });

  it('opens an MVP address untouched, and keeps writing it as it was while only the MVP has something to say', () => {
    go('/acme/project/WEB?status=todo,done&priority=urgent');
    render(<Probe />);
    expect(address()).toBe('/acme/project/WEB?status=todo,done&priority=urgent');
    act(() => state.toggle('priority', 'low'));
    expect(address()).toBe('/acme/project/WEB?status=todo%2Cdone&priority=urgent%2Clow');
  });

  it('writes the conditions the MVP did not have as f parameters, beside the plain ones', () => {
    go('/acme/project/WEB?status=todo&f=label:empty&match=any');
    render(<Probe />);
    expect(state.filters.match).toBe('any');
    act(() => state.toggle('priority', 'low'));
    expect(address()).toBe('/acme/project/WEB?status=todo&priority=low&f=label%3Aempty&match=any');
  });

  it('keeps the same filters object while the address does not change', () => {
    go('/acme/project/WEB?status=todo');
    const { rerender } = render(<Probe />);
    const before = state.filters;
    rerender(<Probe />);
    expect(state.filters).toBe(before);
  });
});

const viewDefaults = filtersFromFields({ status: ['todo'] });
let viewState: IssueFiltersState;
function ViewProbe() {
  viewState = useIssueFilters(FIELDS, { defaults: viewDefaults });
  return <output>{viewState.count}</output>;
}

describe('useIssueFilters: match, "is not" and "No label"', () => {
  beforeEach(() => go('/acme/project/WEB'));
  afterEach(cleanup);

  it('writes the match, the operator and "No label" into the address, and reads them back', () => {
    render(<Probe />);
    act(() => state.setMatch('any'));
    expect(address()).toBe('/acme/project/WEB?match=any');
    act(() => state.toggle('status', 'done', 'is_not'));
    act(() => state.toggle('label', NO_LABEL));
    act(() => state.toggle('priority', 'urgent'));
    expect(decodeURIComponent(address())).toBe(
      '/acme/project/WEB?f=status:nin:done&priority=urgent&f=label:empty&match=any',
    );
    expect(state.filters.match).toBe('any');
    cleanup();
    render(<Probe />);
    expect(filterOperator(state.filters, 'status')).toBe('is_not');
    expect(filterValues(state.filters, 'label')).toEqual([NO_LABEL]);
    expect(state.filters.match).toBe('any');
    expect(state.count).toBe(3);
  });

  it('turns a section to "is not" and back', () => {
    go(`/acme/project/WEB?label=${BUG}`);
    render(<Probe />);
    act(() => state.setOperator('label', 'is_not'));
    expect(decodeURIComponent(address())).toBe(`/acme/project/WEB?f=label:nin:${BUG}`);
    act(() => state.setOperator('label', 'is'));
    expect(address()).toBe(`/acme/project/WEB?label=${BUG}`);
  });

  it('puts "Match all" back with "Clear filters"', () => {
    go('/acme/project/WEB?match=any&status=todo');
    render(<Probe />);
    act(() => state.clear());
    expect(address()).toBe('/acme/project/WEB');
    expect(state.filters.match).toBe('all');
  });
});

describe('useIssueFilters on a saved view', () => {
  beforeEach(() => go('/acme/views/v1'));
  afterEach(cleanup);

  it('shows the view’s stored filters on a plain address', () => {
    render(<ViewProbe />);
    expect(viewState.filters).toBe(viewDefaults);
    expect(viewState.count).toBe(1);
  });

  it('ignores filter parameters until the address is marked as edited', () => {
    go('/acme/views/v1?status=done');
    render(<ViewProbe />);
    expect(filterValues(viewState.filters, 'status')).toEqual(['todo']);
  });

  it('marks an edit in the address and shows it, also when every filter was cleared', () => {
    render(<ViewProbe />);
    act(() => viewState.toggle('priority', 'urgent'));
    expect(address()).toBe('/acme/views/v1?status=todo&priority=urgent&edited=1');
    expect(filterValues(viewState.filters, 'priority')).toEqual(['urgent']);
    act(() => viewState.clear());
    expect(address()).toBe('/acme/views/v1?edited=1');
    expect(viewState.filters.conditions).toEqual([]);
    expect(viewState.active).toBe(false);
  });

  it('leaves the address plain again when the filters come back to the view’s', () => {
    render(<ViewProbe />);
    act(() => viewState.toggle('priority', 'urgent'));
    act(() => viewState.toggle('priority', 'urgent'));
    expect(address()).toBe('/acme/views/v1');
    expect(filterValues(viewState.filters, 'status')).toEqual(['todo']);
  });

  it('lets "Match any" be chosen on a view with one condition, though it filters the same', () => {
    render(<ViewProbe />);
    act(() => viewState.setMatch('any'));
    expect(address()).toBe('/acme/views/v1?status=todo&match=any&edited=1');
    expect(viewState.filters.match).toBe('any');
    act(() => viewState.setMatch('all'));
    expect(address()).toBe('/acme/views/v1');
  });

  it('keeps other parameters, such as the layout', () => {
    go('/acme/views/v1?layout=board');
    render(<ViewProbe />);
    act(() => viewState.toggle('priority', 'urgent'));
    expect(address()).toContain('layout=board');
    expect(address()).toContain('edited=1');
  });

  it('is reset by resetViewAddress', () => {
    go('/acme/views/v1?status=done&f=label%3Aempty&match=any&edited=1&layout=board&other=1');
    resetViewAddress();
    expect(address()).toBe('/acme/views/v1?other=1');
  });
});
