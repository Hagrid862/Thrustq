// @vitest-environment jsdom
/**
 * Delete, archive and duplicate (#697) where a person does them: the "⋯" menu of an issue, `⌘K` on the selected row of
 * a list, several marked rows, and the banner of an archived issue.
 */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { SyncRow } from '@thrustq/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { id, rows, WEB } from '../lib/local-db/testing';
import { Query } from '../lib/store';
import { StoreProvider } from '../lib/store/hooks';
import { ISSUE, issueRows } from '../lib/store/issue-fixture';
import { ANA } from '../lib/store/sidebar-fixture';
import { Store } from '../lib/store/store';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import { setViewportWidth } from '../lib/testing/viewport';
import { toast } from '../lib/toast';
import { clearSelectionMemory } from '../lib/use-selection';
import { ArchivedIssueBanner } from './archived-issue-banner';
import { CommandMenuProvider } from './command-menu-provider';
import { IssueHeaderRow } from './issue-header-row';
import { fakeEngine } from './issue-picker-testing';
import { ProjectIssueList } from './project-issue-list';

const navigation = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock('next/navigation', () => ({
  useParams: () => ({ workspace: 'acme' }),
  useRouter: () => navigation,
  usePathname: () => '/acme',
}));
vi.mock('./create-issue-provider', () => ({ useCreateIssue: () => ({ open: vi.fn() }) }));
vi.mock('../lib/toast', () => ({ toast: vi.fn() }));

const SUB = id('d5');

function storeWith(extra: Partial<SyncRow<'issue'>> = {}, subIssue = false): Store {
  const [first, ...others] = issueRows.issue;
  const issues = [{ ...first, ...extra } as SyncRow<'issue'>, ...others];
  if (subIssue) issues.push({ ...rows.issue(SUB, WEB, 43), title: 'Sub', parent_id: ISSUE } as SyncRow<'issue'>);
  const store = new Store();
  store.batch((tx) => {
    tx.replaceConfirmed({ ...issueRows, issue: issues });
    tx.setStatus('ready');
  });
  return store;
}

function setup(screenUnderTest: 'header' | 'list' | 'banner', store = storeWith()) {
  const fake = fakeEngine();
  // Several marked issues are written as one group.
  const mutateMany = vi.fn(async (changes: { name: string; args: Record<string, unknown> }[]) =>
    Promise.all(changes.map(({ name, args }) => fake.mutate(name, args))),
  );
  const engine = Object.assign(fake.engine, { mutateMany });
  const user = userEvent.setup();
  const issue = new Query(store).row('issue', ISSUE) as SyncRow<'issue'>;
  render(
    <StoreProvider store={store}>
      <SyncIdentityProvider value={{ userId: ANA, workspaceId: id('1') }}>
        <SyncEngineProvider value={engine}>
          <CommandMenuProvider>
            {screenUnderTest === 'header' && <IssueHeaderRow issueId={ISSUE} issueKey="WEB-42" workspace="acme" />}
            {screenUnderTest === 'list' && <ProjectIssueList projectId={WEB} workspace="acme" />}
            {screenUnderTest === 'banner' && <ArchivedIssueBanner issue={issue} />}
          </CommandMenuProvider>
        </SyncEngineProvider>
      </SyncIdentityProvider>
    </StoreProvider>,
  );
  return { user, mutate: fake.mutate };
}

type User = ReturnType<typeof userEvent.setup>;

const pick = async (user: User, name: string) => {
  await user.click(screen.getByRole('button', { name: 'More' }));
  const menu = await screen.findByRole('menu', { name: 'Issue actions' });
  await user.click(within(menu).getByRole('menuitem', { name }));
};

const openCommands = async (user: User) => {
  await user.keyboard('{Control>}k{/Control}');
  await screen.findByRole('dialog', { name: 'Command menu' });
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('combobox')));
};

beforeEach(() => {
  setViewportWidth(1440);
  clearSelectionMemory();
  vi.clearAllMocks();
});
afterEach(cleanup);

describe('the "⋯" menu of an issue', () => {
  it('asks before it deletes, and a canceled question sends nothing', async () => {
    const { user, mutate } = setup('header', storeWith({}, true));
    await pick(user, 'Delete…');
    const dialog = await screen.findByRole('alertdialog', { name: 'Delete WEB-42?' });
    expect(dialog.textContent).toContain('1 sub-issue stays');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(mutate).not.toHaveBeenCalled();
  });

  it('deletes after the question and offers the trash', async () => {
    const { user, mutate } = setup('header');
    await pick(user, 'Delete…');
    await user.click(await screen.findByRole('button', { name: 'Delete issue' }));
    await waitFor(() => expect(mutate).toHaveBeenCalledWith('issue.delete', { issue_id: ISSUE }));
    await waitFor(() => expect(toast).toHaveBeenCalledWith('WEB-42 moved to the trash.', expect.anything()));
  });

  it('archives at once, with Undo', async () => {
    const { user, mutate } = setup('header');
    await pick(user, 'Archive');
    await waitFor(() => expect(toast).toHaveBeenCalledWith('WEB-42 archived.', expect.anything()));
    expect(mutate).toHaveBeenCalledWith('issue.archive', { issue_id: ISSUE });
    vi.mocked(toast).mock.calls[0]?.[1]?.action?.onClick();
    await waitFor(() => expect(mutate).toHaveBeenCalledWith('issue.unarchive', { issue_id: ISSUE }));
  });

  it('duplicates with the sub-issues, the parent first', async () => {
    const { user, mutate } = setup('header', storeWith({}, true));
    await pick(user, 'Duplicate with sub-issues');
    await waitFor(() => expect(mutate).toHaveBeenCalledTimes(2));
    expect(mutate.mock.calls.map(([name]) => name)).toEqual(['issue.create', 'issue.create']);
    const [parent, child] = mutate.mock.calls.map(([, args]) => args);
    expect(parent).toMatchObject({ title: 'Fix the login', project_id: WEB });
    expect(child).toMatchObject({ title: 'Sub', parent_id: parent?.id });
  });

  it('offers no duplicate with sub-issues to an issue without any', async () => {
    const { user } = setup('header');
    await user.click(screen.getByRole('button', { name: 'More' }));
    const menu = await screen.findByRole('menu', { name: 'Issue actions' });
    expect(within(menu).queryByRole('menuitem', { name: 'Duplicate with sub-issues' })).toBeNull();
  });
});

describe('⌘K on the selected row of a list', () => {
  it('asks in a dialog, then deletes that issue', async () => {
    const { user, mutate } = setup('list');
    await user.keyboard('j');
    await openCommands(user);
    await user.keyboard('delete issue{Enter}');
    const dialog = await screen.findByRole('alertdialog', { name: 'Delete WEB-42?' });
    await user.click(within(dialog).getByRole('button', { name: 'Delete issue' }));
    await waitFor(() => expect(mutate).toHaveBeenCalledWith('issue.delete', { issue_id: ISSUE }));
  });

  it('archives the marked issues, one mutation each', async () => {
    const { user, mutate } = setup('list', storeWith({}, true));
    await user.keyboard('jx{Shift>}J{/Shift}');
    await openCommands(user);
    await user.keyboard('archive issues{Enter}');
    await waitFor(() => expect(mutate).toHaveBeenCalledTimes(2));
    expect(mutate.mock.calls.map(([name]) => name)).toEqual(['issue.archive', 'issue.archive']);
  });

  it('asks once before it deletes the marked issues', async () => {
    const { user, mutate } = setup('list', storeWith({}, true));
    await user.keyboard('jx{Shift>}J{/Shift}');
    await openCommands(user);
    await user.keyboard('delete issues{Enter}');
    const dialog = await screen.findByRole('alertdialog', { name: 'Delete 2 issues?' });
    expect(mutate).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Delete issues' }));
    await waitFor(() => expect(mutate).toHaveBeenCalledTimes(2));
    expect(mutate.mock.calls.map(([name]) => name)).toEqual(['issue.delete', 'issue.delete']);
  });

  it('archives and deletes the marked issues from the bulk bar, asking before the delete', async () => {
    const { user, mutate } = setup('list', storeWith({}, true));
    await user.keyboard('jx{Shift>}J{/Shift}');
    await user.click(screen.getByRole('button', { name: 'Archive' }));
    await waitFor(() => expect(mutate).toHaveBeenCalledTimes(2));
    expect(mutate.mock.calls.map(([name]) => name)).toEqual(['issue.archive', 'issue.archive']);
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Delete 2 issues?' });
    expect(mutate).toHaveBeenCalledTimes(2);
    await user.click(within(dialog).getByRole('button', { name: 'Delete issues' }));
    await waitFor(() => expect(mutate).toHaveBeenCalledTimes(4));
    expect(mutate.mock.calls.slice(2).map(([name]) => name)).toEqual(['issue.delete', 'issue.delete']);
  });

  it('keeps an archived issue out of the list', () => {
    setup('list', storeWith({ archived_at: '2026-12-20T10:00:00.000Z' }));
    expect(screen.queryByText('Fix the login')).toBeNull();
  });
});

describe('the banner of an archived issue', () => {
  it('says so and unarchives it', async () => {
    const { user, mutate } = setup('banner', storeWith({ archived_at: '2026-12-20T10:00:00.000Z' }));
    expect(screen.getByText(/It is in no list or board\./)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Unarchive' }));
    expect(mutate).toHaveBeenCalledWith('issue.unarchive', { issue_id: ISSUE });
  });

  it('is not on an issue that is not archived', () => {
    setup('banner');
    expect(screen.queryByText(/It is in no list or board\./)).toBeNull();
  });
});
