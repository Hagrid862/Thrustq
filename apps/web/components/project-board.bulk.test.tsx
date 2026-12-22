// @vitest-environment jsdom
/**
 * Bulk edit on the project board on the real sync engine (#453, P16), by keyboard alone: `X`, `Shift+J` / `Shift+K`, `⌘A`
 * and `←` `→` mark cards across columns, `S P A L I` change all of them as one push, `Esc` clears; a card picked up for
 * a keyboard drag is one card even while others are marked.
 */
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getAnnouncements, resetAnnouncements } from '../lib/announce';
import { useFreshIndexedDb, WEB } from '../lib/local-db/testing';
import { setViewportWidth } from '../lib/testing/viewport';
import { clearToasts, getToasts } from '../lib/toast';
import { clearSelectionMemory } from '../lib/use-selection';
import { closeEngines, issue, issueId, openBulk, refuseIssues } from './bulk-testing';
import { loadIssueBoard } from './lazy-issue-board';
import { ProjectBoard } from './project-board';

vi.mock('next/navigation', () => ({
  useParams: () => ({ workspace: 'acme' }),
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => '/acme',
}));
vi.mock('./create-issue-provider', () => ({ useCreateIssue: () => ({ open: vi.fn() }) }));

const board = <ProjectBoard projectId={WEB} workspace="acme" />;
const issues = () => [
  issue(1),
  issue(2),
  issue(3),
  issue(4, { status: 'in_progress' }),
  issue(5, { status: 'in_progress' }),
];

const marked = () =>
  [...document.querySelectorAll('[data-marked]')].map((card) => card.querySelector('a')?.textContent ?? '');
const selected = () => document.querySelector('[data-selected] a')?.textContent;
const bar = () => document.querySelector('[data-bulk-bar]');
const column = (name: string) => screen.getByRole('group', { name: new RegExp(`^${name}\\b`) });
const titlesIn = (name: string) =>
  within(column(name))
    .queryAllByRole('listitem')
    .map((card) => card.querySelector('a')?.textContent);
const statusOf = (store: { row: (e: 'issue', id: string) => { status: string } | undefined }, n: number) =>
  store.row('issue', issueId(n))?.status;

type User = Awaited<ReturnType<typeof openBulk>>['user'];
async function pick(user: User, key: string, name: string | RegExp, typed: string) {
  await user.keyboard(key);
  await screen.findByRole('listbox', { name });
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('combobox')));
  await user.keyboard(typed);
}

// The board is loaded on demand; these tests are about the board once it is there (lazy-issue-board.test.tsx).
beforeAll(() => loadIssueBoard());

beforeEach(() => {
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
});

describe('focus after the command menu', () => {
  it('stays on the card that a status change moved to another column', async () => {
    const { user } = await openBulk([issue(1), issue(2)], board);
    await user.keyboard('{ArrowDown}');
    await user.keyboard('{Control>}k{/Control}');
    await screen.findByRole('dialog', { name: 'Command menu' });
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('combobox')));
    await user.keyboard('status{Enter}progress{Enter}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => {
      expect(selected()).toBe('Task 1');
      expect(document.activeElement).toBe(document.querySelector('[data-selected]'));
    });
  });
});

describe('focus that the person took elsewhere', () => {
  it('stays on blank space when the card’s status changes from somewhere else', async () => {
    const { user, store } = await openBulk([issue(1), issue(2)], board);
    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(document.querySelector('[data-selected]'));
    await user.click(document.body);
    expect(document.activeElement).toBe(document.body);
    const moved = store.row('issue', issueId(1));
    act(() =>
      store.batch((tx) => tx.putConfirmed('issue', { ...(moved as NonNullable<typeof moved>), status: 'in_progress' })),
    );
    await act(() => new Promise((resolve) => setTimeout(resolve, 30)));
    expect(document.activeElement).toBe(document.body);
  });
});

describe('selecting cards', () => {
  it('marks with X, extends down a column with Shift+J, and goes across columns with the arrows', async () => {
    const { user } = await openBulk(issues(), board);
    await user.keyboard('{ArrowDown}x{Shift>}J{/Shift}');
    expect(marked()).toEqual(['Task 1', 'Task 2']);
    expect(selected()).toBe('Task 2');
    expect(screen.getByText('2 selected')).toBeDefined();
    await user.keyboard('{ArrowRight}x');
    expect(marked()).toEqual(['Task 1', 'Task 2', 'Task 5']);
    await user.keyboard('{Shift>}K{/Shift}');
    expect(marked()).toEqual(['Task 1', 'Task 2', 'Task 4', 'Task 5']);
  });

  it('marks every card with ⌘A, across the columns, and Esc clears', async () => {
    const { user } = await openBulk(issues(), board);
    await user.keyboard('{Control>}a{/Control}');
    expect(marked()).toHaveLength(5);
    expect(screen.getByText('5 selected')).toBeDefined();
    await user.keyboard('{Escape}');
    expect(marked()).toEqual([]);
    expect(bar()).toBeNull();
  });

  it('says each card is selected, and says the count', async () => {
    const { user } = await openBulk(issues(), board);
    await user.keyboard('{ArrowDown}x');
    expect(screen.getByRole('listitem', { name: /^WEB-1: .*, selected$/ })).toBeDefined();
    expect(screen.getByRole('listitem', { name: /^WEB-2: / }).getAttribute('aria-label')).not.toMatch(/selected/);
    expect(getAnnouncements().map((entry) => entry.text)).toEqual(['1 selected']);
  });

  it('marks the range from the last marked card with Shift+click', async () => {
    const { user } = await openBulk(issues(), board);
    await user.keyboard('{ArrowDown}x');
    await user.keyboard('{Shift>}');
    await user.click(within(screen.getByRole('listitem', { name: /^WEB-3: / })).getByRole('link'));
    await user.keyboard('{/Shift}');
    expect(marked()).toEqual(['Task 1', 'Task 2', 'Task 3']);
  });
});

describe('changing the selected cards', () => {
  it('moves every marked card to the status picked, as one push', async () => {
    const { user, store, server } = await openBulk(issues(), board);
    await user.keyboard('{ArrowDown}x{Shift>}J{/Shift}');
    await pick(user, 's', 'Change status of 2 issues', 'review{Enter}');
    expect([1, 2, 3].map((n) => statusOf(store, n))).toEqual(['in_review', 'in_review', 'todo']);
    expect(titlesIn('In Review')).toEqual(['Task 1', 'Task 2']);
    await waitFor(() => expect(server.requests).toHaveLength(1));
    expect(server.requests[0]).toHaveLength(2);
    // The cards changed column, and they are still the marked ones, with the selection on one of them.
    expect(marked()).toEqual(['Task 1', 'Task 2']);
    expect(getAnnouncements().map((entry) => entry.text)).toContain('Status set to In Review: 2 issues');
  });

  it('assigns the marked cards to you with I', async () => {
    const { user, store } = await openBulk(issues(), board);
    await user.keyboard('{Control>}a{/Control}i');
    expect([1, 2, 3, 4, 5].every((n) => store.row('issue', issueId(n))?.assignee_id !== null)).toBe(true);
  });

  it('tells a partial refusal in one notice', async () => {
    const { user, store, server } = await openBulk(issues(), board);
    refuseIssues(server, [issueId(2)]);
    await user.keyboard('{ArrowDown}x{Shift>}J{/Shift}');
    await pick(user, 'p', 'Change priority of 2 issues', 'urg{Enter}');
    await waitFor(() => expect(store.row('issue', issueId(2))?.priority).toBe('none'));
    expect(store.row('issue', issueId(1))?.priority).toBe('urgent');
    expect(getToasts().map((toast) => toast.text)).toEqual([
      'Couldn’t save 1 of 2 issues: WEB-2 (you can’t change this).',
    ]);
  });

  it('picks one card up with Space for a keyboard drag, and the marks stay', async () => {
    const { user, store } = await openBulk(issues(), board);
    await user.keyboard('{ArrowDown}x{Shift>}J{/Shift}');
    await user.keyboard(' {ArrowRight}');
    // While a card is up the keys of bulk edit rest.
    await user.keyboard('x');
    expect(marked()).toEqual(['Task 1', 'Task 2']);
    await user.keyboard('{Escape}');
    expect(statusOf(store, 2)).toBe('todo');
  });
});
