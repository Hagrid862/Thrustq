// @vitest-environment jsdom
/**
 * #702 in the project list on the real sync engine: the due date, cycle, parent and subscription commands of the marked
 * issues, and the due date on a row.
 */
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getAnnouncements, resetAnnouncements } from '../lib/announce';
import { useFreshIndexedDb, WEB } from '../lib/local-db/testing';
import { CURRENT_CYCLE, cycleRows, NOW } from '../lib/store/cycle-fixture';
import { rowText } from '../lib/testing/command-menu';
import { setViewportWidth } from '../lib/testing/viewport';
import { clearToasts } from '../lib/toast';
import { clearSelectionMemory } from '../lib/use-selection';
import { closeEngines, issue, issueId, openBulk } from './bulk-testing';
import { ProjectIssueList } from './project-issue-list';

vi.mock('next/navigation', () => ({
  useParams: () => ({ workspace: 'acme' }),
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => '/acme',
}));
vi.mock('./create-issue-provider', () => ({ useCreateIssue: () => ({ open: vi.fn() }) }));

const list = <ProjectIssueList projectId={WEB} workspace="acme" />;

async function open(overrides: Parameters<typeof issue>[1][] = [{}, {}, {}]) {
  const issues = overrides.map((override, index) => issue(index + 1, override));
  const opened = await openBulk(issues, list);
  act(() => {
    opened.store.batch((tx) => {
      tx.replaceConfirmed({ ...cycleRows, issue: issues, issue_label: [] });
    });
  });
  return opened;
}

type User = Awaited<ReturnType<typeof open>>['user'];

async function menu(user: User, typed: string) {
  await user.keyboard('{Control>}k{/Control}');
  await screen.findByRole('dialog', { name: 'Command menu' });
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('combobox')));
  if (typed) await user.keyboard(typed);
}

const options = () => within(screen.getByRole('listbox')).getAllByRole('option').map(rowText);

const row = (store: Awaited<ReturnType<typeof open>>['store'], n: number) => store.row('issue', issueId(n));

beforeEach(() => {
  // Which cycle of the fixture is the running one depends on the day.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  useFreshIndexedDb();
  window.localStorage.clear();
  setViewportWidth(1440);
  resetAnnouncements();
});
afterEach(() => {
  closeEngines();
  clearSelectionMemory();
  cleanup();
  clearToasts();
  vi.useRealTimers();
});

describe('bulk actions (#702)', () => {
  it('sets and removes the due date of the marked issues, with a date that is typed', async () => {
    const { user, store } = await open();
    await user.keyboard('jxjx');
    await menu(user, 'due date{Enter}');
    expect(options()[0]).toBe('No due dateCurrent');
    await user.keyboard('2027-03-04{Enter}');
    await waitFor(() => expect(row(store, 1)?.due_date).toBe('2027-03-04'));
    expect(row(store, 2)?.due_date).toBe('2027-03-04');
    expect(row(store, 3)?.due_date).toBeNull();
    await menu(user, 'due date{Enter}no due{Enter}');
    await waitFor(() => expect(row(store, 1)?.due_date).toBeNull());
  });

  it('adds the marked issues to a cycle of the team and takes them out', async () => {
    const { user, store } = await open();
    await user.keyboard('jxjx');
    await menu(user, 'add to cycle{Enter}cycle 2{Enter}');
    await waitFor(() => expect(row(store, 1)?.cycle_id).toBe(CURRENT_CYCLE));
    expect(row(store, 2)?.cycle_id).toBe(CURRENT_CYCLE);
    await menu(user, 'remove from cycle{Enter}');
    await waitFor(() => expect(row(store, 2)?.cycle_id).toBeNull());
  });

  it('puts the marked issues under a parent that is not one of them, and takes the parent off', async () => {
    const { user, store } = await open();
    await user.keyboard('jxjx');
    await menu(user, 'set parent{Enter}task{Enter}');
    await waitFor(() => expect(row(store, 1)?.parent_id).toBe(issueId(3)));
    expect(row(store, 2)?.parent_id).toBe(issueId(3));
    await menu(user, 'remove parent{Enter}');
    await waitFor(() => expect(row(store, 1)?.parent_id).toBeNull());
  });

  it('counts only the issues that move when one with sub-issues stays where it is', async () => {
    const { user, store } = await open([{}, {}, {}, { parent_id: issueId(1) }]);
    await user.keyboard('jxjx');
    await menu(user, 'set parent{Enter}task 3{Enter}');
    await waitFor(() => expect(row(store, 2)?.parent_id).toBe(issueId(3)));
    expect(row(store, 1)?.parent_id).toBeNull();
    const said = getAnnouncements().map((announcement) => announcement.text);
    expect(said.some((text) => text.includes(': 1 issue') && text.includes('3'))).toBe(true);
    expect(said.some((text) => text.includes(': 2 issues'))).toBe(false);
  });

  it('subscribes and unsubscribes the marked issues, offering only what changes something', async () => {
    const { user } = await open([{ creator_id: 'someone' }, { creator_id: 'someone' }]);
    await user.keyboard('jxjx');
    await menu(user, 'subscribe');
    expect(options()).toEqual(['2 issues Subscribe']);
    await user.keyboard('{Enter}');
    await menu(user, 'unsubscribe');
    expect(options()).toEqual(['2 issues Unsubscribe']);
    await user.keyboard('{Escape}');
  });
});

describe('the due date on a row (#702)', () => {
  it('shows only where there is one, and changes it from there', async () => {
    const { user, store } = await open([{ due_date: '2020-01-05' }, {}]);
    const cell = screen.getByRole('button', { name: 'Due date: Jan 5, 2020, overdue' });
    expect(screen.queryByRole('button', { name: 'Due date: No due date' })).toBeNull();
    await user.click(cell);
    await screen.findByRole('listbox', { name: 'Set due date' });
    await waitFor(() => expect(document.activeElement?.getAttribute('role')).toBe('combobox'));
    await user.keyboard('2027-03-04{Enter}');
    await waitFor(() => expect(row(store, 1)?.due_date).toBe('2027-03-04'));
  });
});
