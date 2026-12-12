// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FilterField } from '../lib/filters/model';
import { useIssueFilters } from '../lib/filters/use-issue-filters';
import { StoreProvider } from '../lib/store/hooks';
import { BUG, DOCS, FEATURE, issueStore } from '../lib/store/issue-fixture';
import { ANA, BEN } from '../lib/store/sidebar-fixture';
import { FilterBar } from './filter-bar';

vi.mock('next/navigation', async () => (await import('../lib/testing/search-params')).navigationMock());

const FIELDS: readonly FilterField[] = ['status', 'priority', 'label', 'assignee', 'project'];
const WEB = '01939000-0000-7000-8000-0000000000c1';

function Page({ onOpenPanel }: { onOpenPanel?: () => void }) {
  const state = useIssueFilters(FIELDS);
  return (
    <>
      <FilterBar state={state} onOpenPanel={onOpenPanel} />
      <main id="content" tabIndex={-1} />
    </>
  );
}

function open(query: string, onOpenPanel?: () => void) {
  window.history.replaceState(null, '', `/acme/my-issues${query}`);
  render(
    <StoreProvider store={issueStore()}>
      <Page onOpenPanel={onOpenPanel} />
    </StoreProvider>,
  );
  return userEvent.setup();
}

const chip = (name: string) => screen.getByRole('button', { name });

describe('FilterBar', () => {
  beforeEach(() => window.history.replaceState(null, '', '/acme/my-issues'));
  afterEach(cleanup);

  it('is not there without filters', () => {
    open('');
    expect(screen.queryByRole('list', { name: 'Filters' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Clear filters' })).toBeNull();
  });

  it('shows one chip per field, in the panel’s order, reading "Field: values"', () => {
    open(`?assignee=${ANA}&status=in_progress,todo&priority=none&label=${BUG}`);
    const items = within(screen.getByRole('list', { name: 'Filters' })).getAllByRole('listitem');
    expect(items.map((item) => within(item).getAllByRole('button')[0]?.textContent)).toEqual([
      'Status: Todo, In Progress',
      'Priority: No priority',
      'Label: Bug',
      'Assignee: Ana',
    ]);
  });

  it('names the unassigned, a project and a person by their names', () => {
    open(`?assignee=none,${BEN}&project=${WEB}`);
    expect(chip('Assignee: Unassigned, Ben')).toBeTruthy();
    expect(chip('Project: Triage')).toBeTruthy();
  });

  it('spells out two values and counts the rest', () => {
    open(`?label=${BUG},${FEATURE},${DOCS}`);
    expect(chip('Label: Bug, Feature +1')).toBeTruthy();
  });

  it('reads a value it can’t name as "Unknown", so the chip can still be removed', async () => {
    const user = open('?label=01939000-0000-7000-8000-00000000ffff');
    expect(chip('Label: Unknown')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Remove Label filter' }));
    expect(screen.queryByRole('list', { name: 'Filters' })).toBeNull();
  });

  it('removes only the chip’s own field', async () => {
    const user = open('?status=todo&priority=low');
    await user.click(screen.getByRole('button', { name: 'Remove Status filter' }));
    expect(window.location.search).toBe('?priority=low');
    expect(screen.queryByRole('button', { name: 'Status: Todo' })).toBeNull();
    expect(chip('Priority: Low')).toBeTruthy();
  });

  it('clears all the filters with "Clear filters"', async () => {
    const user = open('?status=todo&priority=low');
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(window.location.search).toBe('');
    expect(screen.queryByRole('list', { name: 'Filters' })).toBeNull();
  });

  it('moves the focus to the next chip’s × after a removal, the previous one at the end, the page when none is left', async () => {
    const user = open(`?status=todo&priority=low&label=${BUG}`);
    await user.click(screen.getByRole('button', { name: 'Remove Status filter' }));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Remove Priority filter' }));
    await user.click(screen.getByRole('button', { name: 'Remove Label filter' }));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Remove Priority filter' }));
    await user.click(screen.getByRole('button', { name: 'Remove Priority filter' }));
    expect(document.activeElement).toBe(document.getElementById('content'));
  });

  it('moves the focus to the page after "Clear filters"', async () => {
    const user = open('?status=todo&priority=low');
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(document.activeElement).toBe(document.getElementById('content'));
  });

  describe('before the filters panel exists', () => {
    it('leaves the chips’ text inert and offers no "+ Filter"', () => {
      open('?status=todo');
      expect((chip('Status: Todo') as HTMLButtonElement).disabled).toBe(true);
      expect(screen.queryByRole('button', { name: 'Filter' })).toBeNull();
      expect((screen.getByRole('button', { name: 'Remove Status filter' }) as HTMLButtonElement).disabled).toBe(false);
    });
  });

  describe('with a panel to open', () => {
    it('opens it from a chip and from "+ Filter"', async () => {
      const onOpenPanel = vi.fn();
      const user = open('?status=todo', onOpenPanel);
      await user.click(chip('Status: Todo'));
      await user.click(screen.getByRole('button', { name: 'Filter' }));
      expect(onOpenPanel).toHaveBeenCalledTimes(2);
    });
  });
});
