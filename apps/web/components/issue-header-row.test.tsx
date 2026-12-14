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
import type { SyncEngine } from '../lib/sync';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import { CommandMenuProvider } from './command-menu-provider';
import { IssueHeaderRow } from './issue-header-row';
import { fakeEngine } from './issue-picker-testing';

vi.mock('../lib/toast', () => ({ toast: vi.fn() }));

const B = id('d5');

function setup({ engine }: { engine?: SyncEngine | null } = {}) {
  const fake = fakeEngine();
  const user = userEvent.setup();
  const store = new Store();
  store.batch((tx) => {
    tx.replaceConfirmed({
      ...issueRows,
      issue: [...issueRows.issue, { ...rows.issue(B, WEB, 43), title: 'Add dark mode' } as SyncRow<'issue'>],
    });
    tx.setStatus('ready');
  });
  render(
    <StoreProvider store={store}>
      <SyncIdentityProvider value={{ userId: ANA, workspaceId: id('1') }}>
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

  it('lists the four relation actions under the move and before the copy actions', async () => {
    const { user } = setup();
    await openMenu(user);
    expect(items().map((item) => item.textContent)).toEqual([
      'Move to project',
      'Mark as blocked by…',
      'Mark as blocking…',
      'Relate to…',
      'Mark as duplicate of…',
      'Copy issue ID',
      'Copy link',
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
      'Move to project',
      'Copy issue ID',
      'Copy link',
      'Copy prompt',
    ]);
  });
});
