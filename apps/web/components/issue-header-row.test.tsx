// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { SyncRow } from '@thrustq/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { id, rows, WEB } from '../lib/local-db/testing';
import { StoreProvider } from '../lib/store/hooks';
import { ISSUE, issueRows } from '../lib/store/issue-fixture';
import { ANA } from '../lib/store/sidebar-fixture';
import { Store } from '../lib/store/store';
import type { TableRows } from '../lib/store/tables';
import type { SyncEngine } from '../lib/sync';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import { CommandMenuProvider } from './command-menu-provider';
import { IssueHeaderRow } from './issue-header-row';
import { fakeEngine } from './issue-picker-testing';

// The "⋯" menu and `⌘K` can leave the page (deleting and duplicating an issue), so they ask for the router.
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock('../lib/toast', () => ({ toast: vi.fn() }));

const B = id('d5');

function setup({
  engine,
  userId = ANA,
  extra = {},
}: {
  engine?: SyncEngine | null;
  userId?: string;
  extra?: TableRows;
} = {}) {
  const fake = fakeEngine();
  const user = userEvent.setup();
  const store = new Store();
  store.batch((tx) => {
    tx.replaceConfirmed({
      ...issueRows,
      issue: [...issueRows.issue, { ...rows.issue(B, WEB, 43), title: 'Add dark mode' } as SyncRow<'issue'>],
      ...extra,
    });
    tx.setStatus('ready');
  });
  render(
    <StoreProvider store={store}>
      <SyncIdentityProvider value={{ userId, workspaceId: id('1') }}>
        <SyncEngineProvider value={engine === undefined ? fake.engine : engine}>
          <CommandMenuProvider>
            <IssueHeaderRow issueId={ISSUE} issueKey="WEB-42" workspace="acme" />
          </CommandMenuProvider>
        </SyncEngineProvider>
      </SyncIdentityProvider>
    </StoreProvider>,
  );
  return { user, mutate: fake.mutate };
}

const items = () => within(screen.getByRole('menu', { name: 'Issue actions' })).getAllByRole('menuitem');
const openMenu = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(screen.getByRole('button', { name: 'More' }));
  await waitFor(() => expect(screen.getByRole('menu', { name: 'Issue actions' })).toBeTruthy());
};

describe('the issue menu: relations (P15)', () => {
  afterEach(cleanup);

  it('lists the four relation actions and "Set parent…" under the move and before the copy actions', async () => {
    const { user } = setup();
    await openMenu(user);
    expect(items().map((item) => item.textContent)).toEqual([
      'Move to project',
      'Mark as blocked by…',
      'Mark as blocking…',
      'Relate to…',
      'Mark as duplicate of…',
      'Set parent…',
      'Duplicate',
      'Archive',
      'Delete…',
      'Copy issue ID',
      'Copy link',
      'Copy git branch nameCtrl Shift .',
      'Copy as Markdown',
      'Copy prompt',
    ]);
  });

  it('continues in the command menu, in the step of the action, and a pick sends the mutation, from the keyboard', async () => {
    const { user, mutate } = setup();
    screen.getByRole('button', { name: 'More' }).focus();
    await user.keyboard('{Enter}');
    await screen.findByRole('menu', { name: 'Issue actions' });
    await user.click(screen.getByRole('menuitem', { name: 'Mark as blocked by…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Command menu' });
    // Opened inside its step, like the `/` search: no chip to go back to, the step is in the input's name.
    expect(within(dialog).getByRole('combobox', { name: /Blocked by/ })).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('combobox')));
    await user.keyboard('dark{Enter}');
    expect(mutate).toHaveBeenCalledWith('issue_relation.add', { issue_id: B, related_issue_id: ISSUE, type: 'blocks' });
  });

  it('has no relation items while the person cannot change anything', async () => {
    const { user } = setup({ engine: null });
    await openMenu(user);
    expect(items().map((item) => item.textContent)).toEqual([
      'Move to projectSync stopped',
      'Copy issue ID',
      'Copy link',
      'Copy git branch nameCtrl Shift .',
      'Copy as Markdown',
      'Copy prompt',
    ]);
  });
});

describe('the issue menu: parent (#451)', () => {
  afterEach(cleanup);

  it('continues "Set parent…" in the command menu, in the picker step, and a pick sends the mutation', async () => {
    const { user, mutate } = setup();
    screen.getByRole('button', { name: 'More' }).focus();
    await user.keyboard('{Enter}');
    await screen.findByRole('menu', { name: 'Issue actions' });
    await user.click(screen.getByRole('menuitem', { name: 'Set parent…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Command menu' });
    expect(within(dialog).getByRole('combobox', { name: /Parent/ })).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('combobox')));
    await user.keyboard('dark{Enter}');
    expect(mutate).toHaveBeenCalledWith('issue.set_parent', { issue_id: ISSUE, parent_id: B });
  });

  it('lists "Remove parent" only for an issue that has one, and it sends parent_id null', async () => {
    const { user } = setup();
    await openMenu(user);
    expect(items().map((item) => item.textContent)).not.toContain('Remove parent');
    cleanup();

    const withParent = setup({
      extra: {
        issue: [
          { ...issueRows.issue[0], parent_id: B } as SyncRow<'issue'>,
          { ...rows.issue(B, WEB, 43), title: 'Add dark mode' } as SyncRow<'issue'>,
        ],
      },
    });
    await openMenu(withParent.user);
    expect(items().map((item) => item.textContent)).toContain('Remove parent');
    await withParent.user.click(screen.getByRole('menuitem', { name: 'Remove parent' }));
    expect(withParent.mutate).toHaveBeenCalledWith('issue.set_parent', { issue_id: ISSUE, parent_id: null });
  });
});

// #442: the header's "Subscribe" / "Unsubscribe" button: the label is the action and shows the state.
describe('the subscribe button (#442)', () => {
  afterEach(cleanup);

  it('says Unsubscribe to the person who made the issue and sends issue.unsubscribe', async () => {
    const { user, mutate } = setup();
    await user.click(screen.getByRole('button', { name: 'Unsubscribe' }));
    expect(mutate).toHaveBeenCalledWith('issue.unsubscribe', { issue_id: ISSUE });
  });

  it('says Subscribe to a person with no tie to the issue and sends issue.subscribe', async () => {
    const { user, mutate } = setup({ userId: id('a3') });
    expect(screen.queryByRole('button', { name: 'Unsubscribe' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Subscribe' }));
    expect(mutate).toHaveBeenCalledWith('issue.subscribe', { issue_id: ISSUE });
  });

  it('is reached with Tab and pressed with Enter', async () => {
    const { user, mutate } = setup({ userId: id('a3') });
    const button = screen.getByRole('button', { name: 'Subscribe' });
    await user.tab();
    expect(document.activeElement).toBe(button);
    await user.keyboard('{Enter}');
    expect(mutate).toHaveBeenCalledWith('issue.subscribe', { issue_id: ISSUE });
  });

  it('shows the manual choice over the automatic rules', () => {
    const row = { ...rows.subscription(id('b9'), ISSUE, false), user_id: ANA };
    setup({ extra: { issue_subscription: [row] } });
    expect(screen.getByRole('button', { name: 'Subscribe' })).toBeTruthy();
  });

  it('stays focusable but does nothing while sync is stopped', async () => {
    const { user, mutate } = setup({ engine: null });
    const button = screen.getByRole('button', { name: 'Unsubscribe' });
    expect(button.getAttribute('aria-disabled')).toBe('true');
    await user.click(button);
    expect(mutate).not.toHaveBeenCalled();
  });
});
