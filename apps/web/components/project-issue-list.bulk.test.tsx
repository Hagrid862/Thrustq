// @vitest-environment jsdom
/**
 * Bulk edit in the project list on the real sync engine (#453, P16): `X`, `Shift+J` / `Shift+K`, `Shift+click`, `⌘A` and
 * `Esc` build the selection, a bar says how many, and `S P A L I` and the command menu change every selected issue as one
 * push; a partial refusal is one notice. Keyboard only, as the acceptance asks. Phone web keeps one selection.
 */
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getAnnouncements, resetAnnouncements } from '../lib/announce';
import { ANA, BEN, useFreshIndexedDb, WEB } from '../lib/local-db/testing';
import { DOCS, FEATURE } from '../lib/store/issue-fixture';
import { setViewportWidth } from '../lib/testing/viewport';
import { clearToasts, getToasts } from '../lib/toast';
import { clearSelectionMemory } from '../lib/use-selection';
import { closeEngines, issue, issueId, openBulk, refuseIssues } from './bulk-testing';
import { ProjectIssueList } from './project-issue-list';

vi.mock('next/navigation', () => ({
  useParams: () => ({ workspace: 'acme' }),
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => '/acme',
}));
vi.mock('./create-issue-provider', () => ({ useCreateIssue: () => ({ open: vi.fn() }) }));

const list = <ProjectIssueList projectId={WEB} workspace="acme" />;
const open = (count: number, options?: Parameters<typeof openBulk>[2]) =>
  openBulk(
    Array.from({ length: count }, (_, index) => issue(index + 1)),
    list,
    options,
  );

const rowOf = (n: number) => screen.getByRole('group', { name: new RegExp(`^WEB-${n}: `) });
const marked = () =>
  [...document.querySelectorAll('[data-marked]')].map((row) => row.querySelector('a')?.textContent ?? '');
const bar = () => document.querySelector('[data-bulk-bar]');
const said = () => getAnnouncements().map((entry) => entry.text);
const statusOf = (store: { row: (e: 'issue', id: string) => { status: string } | undefined }, n: number) =>
  store.row('issue', issueId(n))?.status;

/** A key opens a picker, and what is typed goes into its field once that has focus (not before: it would be a shortcut). */
async function pick(user: Awaited<ReturnType<typeof open>>['user'], key: string, name: string | RegExp, typed: string) {
  await user.keyboard(key);
  await screen.findByRole('listbox', { name });
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('combobox')));
  if (typed) await user.keyboard(typed);
}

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

describe('selecting several issues', () => {
  it('marks the selected issue with X and unmarks it with X again, and shows how many in a bar', async () => {
    const { user } = await open(4);
    expect(bar()).toBeNull();
    await user.keyboard('jx');
    expect(marked()).toEqual(['Task 1']);
    expect(screen.getByText('1 selected')).toBeDefined();
    await user.keyboard('jjx');
    expect(marked()).toEqual(['Task 1', 'Task 3']);
    expect(screen.getByText('2 selected')).toBeDefined();
    await user.keyboard('x');
    expect(marked()).toEqual(['Task 1']);
  });

  it('extends with Shift+J and Shift+K, from the selected issue, and marks the one it ends on', async () => {
    const { user } = await open(5);
    await user.keyboard('j{Shift>}JJ{/Shift}');
    expect(marked()).toEqual(['Task 1', 'Task 2', 'Task 3']);
    expect(document.querySelector('[data-selected] a')?.textContent).toBe('Task 3');
    await user.keyboard('jj{Shift>}K{/Shift}');
    expect(marked()).toEqual(['Task 1', 'Task 2', 'Task 3', 'Task 4', 'Task 5']);
    expect(document.querySelector('[data-selected] a')?.textContent).toBe('Task 4');
  });

  it('extends from nothing: Shift+J selects and marks the first issue', async () => {
    const { user } = await open(3);
    await user.keyboard('{Shift>}J{/Shift}');
    expect(marked()).toEqual(['Task 1']);
  });

  it('marks the range from the last marked issue with Shift+click, and does not open the issue', async () => {
    const { user } = await open(6);
    await user.keyboard('jjx');
    const link = within(rowOf(5)).getByRole('link');
    const clicked = vi.fn();
    link.addEventListener('click', clicked);
    await user.keyboard('{Shift>}');
    await user.click(link);
    await user.keyboard('{/Shift}');
    expect(marked()).toEqual(['Task 2', 'Task 3', 'Task 4', 'Task 5']);
    // The link's own click handler (the router) never saw it: the click was taken at the row.
    expect(clicked).not.toHaveBeenCalled();
    expect(document.querySelector('[data-selected] a')?.textContent).toBe('Task 5');
  });

  it('marks every issue that is shown with ⌘A, and not the ones in a closed group', async () => {
    const { user } = await open(3);
    await user.keyboard('{Control>}a{/Control}');
    expect(marked()).toEqual(['Task 1', 'Task 2', 'Task 3']);
    expect(screen.getByText('3 selected')).toBeDefined();
    // The keys then act on a row the selection stands on: the first one took it.
    expect(document.querySelector('[data-selected] a')?.textContent).toBe('Task 1');
  });

  it('leaves ⌘A to the browser in a field', async () => {
    const { user } = await open(3);
    const field = document.createElement('input');
    document.body.append(field);
    field.focus();
    await user.keyboard('{Control>}a{/Control}');
    expect(marked()).toEqual([]);
    field.remove();
  });

  it('clears with Esc, and with the Clear button', async () => {
    const { user } = await open(3);
    await user.keyboard('jxjx{Escape}');
    expect(marked()).toEqual([]);
    expect(bar()).toBeNull();
    await user.keyboard('x');
    expect(marked()).toEqual(['Task 2']);
    await user.click(screen.getByRole('button', { name: 'Clear selection' }));
    expect(marked()).toEqual([]);
  });

  it('keeps focus on the selected row when Clear selection takes the bar away', async () => {
    const { user } = await open(3);
    await user.keyboard('jxjx');
    await user.click(screen.getByRole('button', { name: 'Clear selection' }));
    expect(bar()).toBeNull();
    expect(document.activeElement).toBe(document.querySelector('[data-selected]'));
  });

  it('lets J and K move on without changing the marks', async () => {
    const { user } = await open(4);
    await user.keyboard('jxjjj');
    expect(marked()).toEqual(['Task 1']);
    expect(document.querySelector('[data-selected] a')?.textContent).toBe('Task 4');
  });

  it('says each row is selected and says the count', async () => {
    const { user } = await open(3);
    await user.keyboard('jx');
    expect(rowOf(1).getAttribute('aria-label')).toMatch(/, selected$/);
    expect(rowOf(2).getAttribute('aria-label')).not.toMatch(/selected/);
    await user.keyboard('jx');
    expect(said()).toEqual(['1 selected', '2 selected']);
    await user.keyboard('{Escape}');
    expect(said().at(-1)).toBe('Selection cleared');
    expect(rowOf(1).getAttribute('aria-label')).not.toMatch(/selected/);
  });

  it('drops a marked issue that leaves the list, and the bar with the last one', async () => {
    const { user, store } = await open(3);
    await user.keyboard('jx');
    await user.keyboard('s');
    await screen.findByRole('listbox', { name: /change status of 1 issue/i });
    await user.click(await screen.findByRole('option', { name: /Done/ }));
    await waitFor(() => expect(statusOf(store, 1)).toBe('done'));
    // Done is a closed group: the issue is out of the list, so it is no longer marked.
    await waitFor(() => expect(bar()).toBeNull());
  });
});

describe('changing the selected issues', () => {
  it('sets the status of every marked issue as one push, announces it once, and leaves the others', async () => {
    const { user, store, server } = await open(5);
    await user.keyboard('jxjxjxjj');
    await pick(user, 's', 'Change status of 3 issues', 'progress{Enter}');
    expect([1, 2, 3, 4, 5].map((n) => statusOf(store, n))).toEqual([
      'in_progress',
      'in_progress',
      'in_progress',
      'todo',
      'todo',
    ]);
    await waitFor(() => expect(server.requests).toHaveLength(1));
    expect(server.requests[0]).toHaveLength(3);
    expect(said()).toContain('Status set to In Progress: 3 issues');
    // Focus is back on the row the picker hung from, and the marks are still there.
    await waitFor(() => expect(document.activeElement?.getAttribute('data-issue-id')).toBe(issueId(5)));
    expect(marked()).toEqual(['Task 1', 'Task 2', 'Task 3']);
  });

  it('leaves out an issue that already has the value', async () => {
    const { user, server } = await open(3);
    await user.keyboard('{Control>}a{/Control}');
    await pick(user, 's', /change status/i, '');
    // Todo is what all three have: it is checked, and picking it does nothing.
    expect(within(screen.getByRole('listbox')).getByRole('option', { name: /Todo/, selected: true })).toBeDefined();
    await user.keyboard('todo{Enter}');
    expect(server.requests).toEqual([]);
  });

  it('sets priority and assignee, and an assignee must see every project', async () => {
    const { user, store, server } = await open(3);
    await user.keyboard('{Control>}a{/Control}');
    await pick(user, 'p', 'Change priority of 3 issues', 'urg{Enter}');
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
    await pick(user, 'a', 'Assign 3 issues to', 'ben{Enter}');
    expect([1, 2, 3].map((n) => store.row('issue', issueId(n))?.priority)).toEqual(['urgent', 'urgent', 'urgent']);
    expect([1, 2, 3].map((n) => store.row('issue', issueId(n))?.assignee_id)).toEqual([BEN, BEN, BEN]);
    await waitFor(() => expect(server.requests.flat()).toHaveLength(6));
  });

  it('assigns every marked issue to you with I, and declines when all are yours already', async () => {
    const { user, store, server } = await open(3);
    await user.keyboard('{Control>}a{/Control}i');
    expect([1, 2, 3].map((n) => store.row('issue', issueId(n))?.assignee_id)).toEqual([ANA, ANA, ANA]);
    await waitFor(() => expect(server.requests).toHaveLength(1));
    expect(said()).toContain('Assigned to Ana: 3 issues');
    await user.keyboard('i');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(server.requests).toHaveLength(1);
  });

  it('puts a label on the issues that lack it, and takes it off all of them when they all have it', async () => {
    const { user, store } = await open(3);
    const labelsOf = (n: number) => store.rows('issue_label').filter((link) => link.issue_id === issueId(n)).length;
    await user.keyboard('{Control>}a{/Control}');
    await user.keyboard('l');
    const picker = await screen.findByRole('listbox', { name: 'Add labels to 3 issues' });
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('combobox')));
    // Bug is on one of the three: not checked, and picking it puts it on the other two.
    expect(within(picker).queryAllByRole('option', { selected: true })).toEqual([]);
    await user.keyboard('bug{Enter}');
    await waitFor(() => expect([1, 2, 3].map(labelsOf)).toEqual([1, 1, 1]));
    expect(
      within(picker)
        .getAllByRole('option', { selected: true })
        .map((option) => option.textContent),
    ).toEqual(['Bug']);
    await user.keyboard('{Backspace}{Backspace}{Backspace}');
    await user.keyboard('bug{Enter}');
    await waitFor(() => expect([1, 2, 3].map(labelsOf)).toEqual([0, 0, 0]));
    await user.keyboard('{Escape}');
    expect(store.rows('label').map((label) => label.id)).toContain(FEATURE);
    expect(store.rows('label').map((label) => label.id)).toContain(DOCS);
  });

  it('changes the issue of the cell clicked only, unless its row is one of the marked ones', async () => {
    const { user, store } = await open(4);
    await user.keyboard('jxjx');
    await user.click(within(rowOf(4)).getByRole('button', { name: /^Priority:/ }));
    await screen.findByRole('listbox', { name: /^Change priority$/ });
    await user.click(await screen.findByRole('option', { name: /High/ }));
    expect([1, 2, 3, 4].map((n) => store.row('issue', issueId(n))?.priority)).toEqual(['none', 'none', 'none', 'high']);
    await user.click(within(rowOf(1)).getByRole('button', { name: /^Priority:/ }));
    await screen.findByRole('listbox', { name: 'Change priority of 2 issues' });
    await user.click(await screen.findByRole('option', { name: /Low/ }));
    expect([1, 2, 3, 4].map((n) => store.row('issue', issueId(n))?.priority)).toEqual(['low', 'low', 'none', 'high']);
  });

  it('does nothing while the person cannot change anything', async () => {
    const { user } = await open(2, { connected: false });
    await user.keyboard('jxs');
    expect(screen.queryByRole('listbox')).toBeNull();
  });
});

describe('a partial refusal', () => {
  it('rolls back the refused issues only and tells them in one notice that names each', async () => {
    const { user, store, server } = await open(5);
    refuseIssues(server, [issueId(2), issueId(4)]);
    await user.keyboard('{Control>}a{/Control}');
    await pick(user, 's', 'Change status of 5 issues', 'progress{Enter}');
    await waitFor(() => expect(statusOf(store, 2)).toBe('todo'));
    expect([1, 2, 3, 4, 5].map((n) => statusOf(store, n))).toEqual([
      'in_progress',
      'todo',
      'in_progress',
      'todo',
      'in_progress',
    ]);
    const notices = getToasts().filter((toast) => toast.kind === 'rollback');
    expect(notices.map((toast) => toast.text)).toEqual([
      'Couldn’t save 2 of 5 issues: WEB-2 (you can’t change this), WEB-4 (you can’t change this).',
    ]);
    // The refused rows are marked still, so the person can try again or look at them.
    expect(marked()).toHaveLength(5);
  });

  it('tells one refused issue as a one-issue notice does, and nothing when all are saved', async () => {
    const { user, server } = await open(3);
    refuseIssues(server, [issueId(3)], 'archived');
    await user.keyboard('{Control>}a{/Control}');
    await pick(user, 'p', /change priority/i, 'low{Enter}');
    await waitFor(() => expect(getToasts().length).toBeGreaterThan(0));
    expect(getToasts().map((toast) => toast.text)).toEqual([
      'Couldn’t save 1 of 3 issues: WEB-3 (this project is archived).',
    ]);
  });

  it('is quiet when every issue is saved', async () => {
    const { user, server } = await open(3);
    await user.keyboard('{Control>}a{/Control}');
    await pick(user, 'p', /change priority/i, 'low{Enter}');
    await waitFor(() => expect(server.requests).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(getToasts()).toEqual([]);
  });
});

describe('the command menu', () => {
  const menu = async (user: Awaited<ReturnType<typeof open>>['user']) => {
    await user.keyboard('{Control>}k{/Control}');
    await screen.findByRole('dialog', { name: 'Command menu' });
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('combobox')));
  };

  it('lists the commands of the selected issues, naming how many, and not the ones of one issue', async () => {
    const { user } = await open(3);
    await user.keyboard('jxjx');
    await menu(user);
    const rows = within(screen.getByRole('listbox'))
      .getAllByRole('option')
      .map((option) => option.textContent ?? '');
    const titles = ['Set status…', 'Set priority…', 'Assign to…', 'Assign to me', 'Add labels…', 'Move to project…'];
    // The reference says how many issues; the keycap of the command follows its title.
    expect(rows.slice(0, 6).map((row, index) => row.startsWith(`2 issues${titles[index]}`))).toEqual(
      Array(6).fill(true),
    );
    // The commands of one issue are not there beside them.
    expect(rows.join(' ')).not.toMatch(/WEB-\d/);
  });

  it('puts focus on the selected row after a status change took the row into a closed group', async () => {
    const { user } = await open(3);
    await user.keyboard('j');
    await menu(user);
    await user.keyboard('status{Enter}done{Enter}');
    await waitFor(() => expect(screen.queryByRole('group', { name: /^WEB-1: / })).toBeNull());
    await waitFor(() => {
      const selected = document.querySelector('[data-selected]');
      expect(selected?.querySelector('a')?.textContent).toBe('Task 2');
      expect(document.activeElement).toBe(selected);
    });
  });

  it('sets the status of all the selected issues, as one push', async () => {
    const { user, store, server } = await open(4);
    await user.keyboard('jxjxjj');
    await menu(user);
    await user.keyboard('status{Enter}progress{Enter}');
    expect([1, 2, 3, 4].map((n) => statusOf(store, n))).toEqual(['in_progress', 'in_progress', 'todo', 'todo']);
    await waitFor(() => expect(server.requests).toHaveLength(1));
    expect(server.requests[0]).toHaveLength(2);
  });

  it('asks once before it moves several issues, and moves them with one push', async () => {
    const { user, server } = await open(3);
    await user.keyboard('{Control>}a{/Control}');
    await menu(user);
    await user.keyboard('move{Enter}');
    await screen.findByPlaceholderText('Find a project…');
    const options = await screen.findAllByRole('option');
    // Web is the project of all three: the other projects are the targets.
    expect(options.map((option) => option.textContent ?? '')).not.toContain('Web');
    await user.keyboard('{Enter}');
    const dialog = await screen.findByRole('dialog', { name: /^Move 3 issues to / });
    expect(dialog.textContent).toMatch(/3 issues will get a new ID/);
    await user.click(within(dialog).getByRole('button', { name: 'Move issues' }));
    await waitFor(() => expect(server.requests).toHaveLength(1));
    expect(server.requests[0]).toHaveLength(3);
  });
});

describe('in a narrow window with a mouse and a keyboard', () => {
  it('keeps bulk edit: X marks and the bar shows', async () => {
    setViewportWidth(400);
    const { user } = await open(3);
    await user.keyboard('jx{Shift>}J{/Shift}');
    expect(marked()).toEqual(['Task 1', 'Task 2']);
    expect(bar()).not.toBeNull();
  });
});

describe('on a phone', () => {
  it('keeps one selection: X, Shift+J, ⌘A and Shift+click mark nothing and no bar is shown', async () => {
    setViewportWidth(400, 'coarse');
    const { user } = await open(3);
    await user.keyboard('jx{Shift>}J{/Shift}{Control>}a{/Control}');
    expect(marked()).toEqual([]);
    expect(bar()).toBeNull();
    // J moved the selection (one selection works), the other keys did not mark.
    expect(document.querySelector('[data-selected] a')?.textContent).toBe('Task 1');
  });
});
