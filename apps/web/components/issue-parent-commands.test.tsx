// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { SyncRow } from '@thrustq/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getAnnouncements, resetAnnouncements } from '../lib/announce';
import { id, rows, WEB } from '../lib/local-db/testing';
import { StoreProvider } from '../lib/store/hooks';
import { ISSUE, issueRows } from '../lib/store/issue-fixture';
import { ANA, OLD, WEBSITE } from '../lib/store/sidebar-fixture';
import { Store } from '../lib/store/store';
import type { SyncEngine } from '../lib/sync';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import { commandTitles } from '../lib/testing/command-menu';
import { CommandMenuProvider } from './command-menu-provider';
import { IssueCommands } from './issue-commands';
import { fakeEngine, OFFLINE } from './issue-picker-testing';
import { IssueSubIssues } from './issue-sub-issues';

// The "⋯" menu and `⌘K` can leave the page (deleting and duplicating an issue), so they ask for the router.
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock('../lib/toast', () => ({ toast: vi.fn() }));

// "Add existing issue…", "Set parent…" and "Remove parent" (#451): which issues the pickers list, what each pick sends,
// and when the commands are there at all. The rule is the server's `invalid_parent` (#202), checked before the request.

const PLAN = id('d5'); // WEB-43: top level, no sub-issues: can be either
const FOOTER = id('d6'); // WEB-44: top level with a sub-issue: can be a parent, not a sub-issue
const CHILD = id('d7'); // WEB-45: a sub-issue of FOOTER: neither
const SITE = id('d8'); // SITE-3: another project
const ARCHIVED = id('d9'); // OLD-2: an archived project

const at = (issueId: string, number: number, fields: Partial<SyncRow<'issue'>> = {}): SyncRow<'issue'> => ({
  ...rows.issue(issueId, WEB, number),
  ...fields,
});

const base: SyncRow<'issue'>[] = [
  ...issueRows.issue,
  at(PLAN, 43, { title: 'Dark mode plan' }),
  at(FOOTER, 44, { title: 'Dark footer' }),
  at(CHILD, 45, { title: 'Dark child', parent_id: FOOTER }),
  { ...rows.issue(SITE, WEBSITE, 3), title: 'Dark site' },
  { ...rows.issue(ARCHIVED, OLD, 2), title: 'Dark relic' },
];

type Setup = {
  issues?: SyncRow<'issue'>[];
  issueId?: string;
  engine?: SyncEngine | null;
  withMenu?: boolean;
};

function setup({ issues = base, issueId = ISSUE, engine, withMenu = true }: Setup = {}) {
  const fake = fakeEngine();
  const user = userEvent.setup();
  const store = new Store();
  store.batch((tx) => {
    tx.replaceConfirmed({ ...issueRows, issue: issues });
    tx.setStatus('ready');
  });
  const current = issues.find((row) => row.id === issueId) as SyncRow<'issue'>;
  const block = <IssueSubIssues issue={current} workspace="acme" />;
  render(
    <StoreProvider store={store}>
      <SyncIdentityProvider value={{ userId: ANA, workspaceId: id('1') }}>
        <SyncEngineProvider value={engine === undefined ? fake.engine : engine}>
          {withMenu ? (
            <CommandMenuProvider>
              <IssueCommands issueId={issueId} workspace="acme" />
              {block}
            </CommandMenuProvider>
          ) : (
            block
          )}
        </SyncEngineProvider>
      </SyncIdentityProvider>
    </StoreProvider>,
  );
  return { user, mutate: fake.mutate, store };
}

type User = ReturnType<typeof userEvent.setup>;
const open = async (user: User) => {
  await user.keyboard('{Control>}k{/Control}');
  await screen.findByRole('dialog', { name: 'Command menu' });
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('combobox')));
};
const titles = commandTitles;
const chip = () => within(screen.getByRole('dialog')).queryByRole('button', { name: /, back$/ })?.textContent;
const said = () => getAnnouncements().map((entry) => entry.text);
const addExisting = () => screen.getByRole('button', { name: 'Add existing issue…' });

/** Opens "Set parent…" in `⌘K` and searches `text`. */
async function searchParent(user: User, text: string) {
  await open(user);
  await user.keyboard('set parent{Enter}');
  await user.keyboard(text);
}

/** Presses the block's button, which continues in the command menu's picker, and searches `text`. */
async function searchSubIssue(user: User, text: string) {
  await user.click(addExisting());
  await screen.findByRole('dialog', { name: 'Command menu' });
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('combobox')));
  await user.keyboard(text);
}

describe('Add existing issue… (the sub-issues block)', () => {
  afterEach(() => {
    cleanup();
    resetAnnouncements();
  });

  it('opens the issue picker of the command menu with the keyboard, in its own step', async () => {
    const { user } = setup();
    addExisting().focus();
    await user.keyboard('{Enter}');
    await screen.findByRole('dialog', { name: 'Command menu' });
    expect(screen.getByRole('combobox', { name: /Sub-issue/ })).toBeTruthy();
    expect(screen.getByRole('combobox').getAttribute('placeholder')).toBe('Find the issue to add…');
  });

  it('lists only issues that can be a sub-issue here: same project, no sub-issues of their own, not a sub-issue yet', async () => {
    const { user } = setup();
    await searchSubIssue(user, 'dark');
    // Not: Dark footer (has a sub-issue), Dark child (is one), Dark site (another project), Dark relic (archived project).
    expect(titles()).toEqual(['WEB-43 Dark mode plan']);
  });

  it('never lists the issue itself', async () => {
    const { user } = setup();
    await searchSubIssue(user, 'login');
    expect(screen.queryAllByRole('option')).toHaveLength(0);
  });

  it('still finds the issue when more than a page of other issues match the same words', async () => {
    const others = Array.from({ length: 30 }, (_, index) => ({
      ...rows.issue(id(`b${index.toString(16).padStart(2, '0')}`), WEBSITE, 100 + index),
      title: `Dark ${index}`,
      // Newer than the issue wanted, so the search puts them first.
      updated_at: '2030-01-01T00:00:00.000Z',
    }));
    const { user } = setup({ issues: [...base, ...others] });
    await searchSubIssue(user, 'dark');
    expect(titles()).toEqual(['WEB-43 Dark mode plan']);
  });

  it('sends issue.set_parent for the picked issue with the open one as its parent, and says so', async () => {
    const { user, mutate } = setup();
    await searchSubIssue(user, 'plan');
    await user.keyboard('{Enter}');
    expect(mutate).toHaveBeenCalledTimes(1);
    expect(mutate).toHaveBeenCalledWith('issue.set_parent', { issue_id: PLAN, parent_id: ISSUE });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(said()).toEqual(['WEB-43 added as a sub-issue']);
  });

  it('is next to "Add sub-issue" once there are sub-issues too', () => {
    setup({ issues: [...base, at(id('da'), 50, { title: 'Existing step', parent_id: ISSUE })] });
    const region = screen.getByRole('region', { name: 'Sub-issues' });
    expect(within(region).getByRole('button', { name: 'Add sub-issue' })).toBeTruthy();
    expect(within(region).getByRole('button', { name: 'Add existing issue…' })).toBeTruthy();
  });

  it('is not on a sub-issue, which has no block', () => {
    setup({ issueId: CHILD });
    expect(screen.queryByRole('region', { name: 'Sub-issues' })).toBeNull();
  });

  it('is disabled while the person cannot change anything, and opens nothing', async () => {
    const { user } = setup({ engine: null });
    expect(addExisting().getAttribute('aria-disabled')).toBe('true');
    await user.click(addExisting());
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('is not there without a command menu to continue in', () => {
    setup({ withMenu: false });
    expect(screen.queryByRole('button', { name: 'Add existing issue…' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Add sub-issue' })).toBeTruthy();
  });
});

describe('Set parent… and Remove parent (⌘K)', () => {
  afterEach(() => {
    cleanup();
    resetAnnouncements();
  });

  it('finds Set parent… by the start of its title, and not "Remove parent" for an issue with no parent', async () => {
    const { user } = setup();
    await open(user);
    await user.keyboard('set par');
    expect(titles()).toEqual(['WEB-42 Set parent…']);
    await user.keyboard('{Enter}');
    expect(chip()).toBe('Parent');
    expect(screen.getByRole('combobox').getAttribute('placeholder')).toBe('Find the parent issue…');
    await user.keyboard('{Escape}');
    await user.keyboard('{Control>}a{/Control}remove');
    expect(titles().join(' ')).not.toContain('Remove parent');
  });

  it('does not let a word of an issue title reach the commands: "parent" or "remove" alone find neither', async () => {
    const { user } = setup({ issues: base.map((row) => (row.id === ISSUE ? { ...row, parent_id: PLAN } : row)) });
    await open(user);
    await user.keyboard('parent');
    expect(titles().join(' ')).not.toContain('Remove parent');
  });

  it('lists the issues that can be the parent: same project, not a sub-issue, not the issue itself', async () => {
    const { user } = setup();
    await searchParent(user, 'dark');
    // Dark footer already has a sub-issue, which is fine for a parent. Not: Dark child (a sub-issue), Dark site and
    // Dark relic (other projects).
    expect(titles().sort()).toEqual(['WEB-43 Dark mode plan', 'WEB-44 Dark footer']);
    await user.keyboard('{Control>}a{/Control}login');
    expect(screen.queryAllByRole('option')).toHaveLength(0);
  });

  it('sends issue.set_parent for the open issue with the picked one as its parent, and says so', async () => {
    const { user, mutate } = setup();
    await searchParent(user, 'plan');
    await user.keyboard('{Enter}');
    expect(mutate).toHaveBeenCalledTimes(1);
    expect(mutate).toHaveBeenCalledWith('issue.set_parent', { issue_id: ISSUE, parent_id: PLAN });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(said()).toEqual(['Parent set to WEB-43']);
  });

  it('is not listed for an issue that has sub-issues: the server keeps to one level', async () => {
    const { user } = setup({ issues: base.map((row) => (row.id === CHILD ? { ...row, parent_id: ISSUE } : row)) });
    await open(user);
    await user.keyboard('set par');
    expect(titles().join(' ')).not.toContain('Set parent');
  });

  it('marks the current parent and sends nothing when it is picked again', async () => {
    const { user, mutate } = setup({
      issues: base.map((row) => (row.id === ISSUE ? { ...row, parent_id: PLAN } : row)),
    });
    await searchParent(user, 'plan');
    expect(titles()).toEqual(['WEB-43 Dark mode planCurrent']);
    await user.keyboard('{Enter}');
    expect(mutate).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(said()).toEqual([]);
  });

  it('moves a sub-issue under another parent', async () => {
    const { user, mutate } = setup({
      issues: base.map((row) => (row.id === ISSUE ? { ...row, parent_id: PLAN } : row)),
    });
    await searchParent(user, 'footer');
    await user.keyboard('{Enter}');
    expect(mutate).toHaveBeenCalledWith('issue.set_parent', { issue_id: ISSUE, parent_id: FOOTER });
  });

  it('removes the parent: parent_id null, and says so', async () => {
    const { user, mutate } = setup({
      issues: base.map((row) => (row.id === ISSUE ? { ...row, parent_id: PLAN } : row)),
    });
    await open(user);
    await user.keyboard('remove par');
    expect(titles()).toEqual(['WEB-42 Remove parent']);
    await user.keyboard('{Enter}');
    expect(mutate).toHaveBeenCalledWith('issue.set_parent', { issue_id: ISSUE, parent_id: null });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(said()).toEqual(['Parent removed']);
  });

  it('lists neither while the person cannot change anything', async () => {
    const { user } = setup({ engine: null });
    await open(user);
    await user.keyboard('set par');
    expect(titles().join(' ')).not.toContain('Set parent');
  });

  it('lists neither for an issue of an archived project', async () => {
    const { user } = setup({
      issues: [...base, { ...rows.issue(id('db'), OLD, 3), title: 'Old thing' }],
      issueId: id('db'),
    });
    await open(user);
    await user.keyboard('set par');
    expect(titles().join(' ')).not.toContain('Set parent');
  });

  it('is disabled with the connection down too (a change queues, so it is not): sync stopped is the only block', async () => {
    const { engine } = fakeEngine(undefined, OFFLINE);
    const { user } = setup({ engine });
    await open(user);
    await user.keyboard('set par');
    expect(titles()).toEqual(['WEB-42 Set parent…']);
  });
});
