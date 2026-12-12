// @vitest-environment jsdom
/**
 * The issue actions of the command menu follow the issue in context (F12, #194): the keyboard-selected row of a list
 * and the open issue, and nothing while neither exists. Rendered with the real list and the real issue view.
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { id, WEB } from '../lib/local-db/testing';
import { StoreProvider } from '../lib/store/hooks';
import { ISSUE, issueStore } from '../lib/store/issue-fixture';
import { ANA } from '../lib/store/sidebar-fixture';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import { setViewportWidth } from '../lib/testing/viewport';
import { clearSelectionMemory } from '../lib/use-selection';
import { CommandMenuProvider } from './command-menu-provider';
import { fakeEngine, optionTexts } from './issue-picker-testing';
import { IssueView } from './issue-view';
import { ProjectIssueList } from './project-issue-list';

vi.mock('next/navigation', () => ({ useParams: () => ({ workspace: 'acme' }), useRouter: () => ({ push: vi.fn() }) }));
vi.mock('./create-issue-provider', () => ({ useCreateIssue: () => ({ open: vi.fn() }) }));

function setup(screenUnderTest: 'list' | 'issue') {
  const fake = fakeEngine();
  const user = userEvent.setup();
  render(
    <StoreProvider store={issueStore()}>
      <SyncIdentityProvider value={{ userId: ANA, workspaceId: id('1') }}>
        <SyncEngineProvider value={fake.engine}>
          <CommandMenuProvider>
            {screenUnderTest === 'list' ? (
              <ProjectIssueList projectId={WEB} workspace="acme" />
            ) : (
              <IssueView workspace="acme" issueRef="WEB-42" />
            )}
          </CommandMenuProvider>
        </SyncEngineProvider>
      </SyncIdentityProvider>
    </StoreProvider>,
  );
  return { user, mutate: fake.mutate };
}

const open = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.keyboard('{Control>}k{/Control}');
  await screen.findByRole('dialog', { name: 'Command menu' });
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('combobox')));
};
const titles = () => optionTexts(screen.getByRole('listbox'));

beforeEach(() => {
  setViewportWidth(1440);
  clearSelectionMemory();
});
afterEach(cleanup);

describe('issue actions in the command menu, by context', () => {
  it('lists nothing for a list with no row selected', async () => {
    const { user } = setup('list');
    await open(user);
    expect(screen.queryAllByRole('option')).toEqual([]);
  });

  it('acts on the keyboard-selected row of a list, and keeps the selection on it', async () => {
    const { user, mutate } = setup('list');
    await user.keyboard('j');
    await open(user);
    expect(titles()[0]).toBe('Set status…WEB-42');
    await user.keyboard('priority{Enter}high{Enter}');
    expect(mutate).toHaveBeenCalledWith('issue.set_priority', { issue_id: ISSUE, priority: 'high' });
    // Focus is back on the row it came from.
    await waitFor(() => expect(document.activeElement?.getAttribute('data-issue-id')).toBe(ISSUE));
  });

  it('acts on the open issue', async () => {
    const { user, mutate } = setup('issue');
    await open(user);
    expect(titles()).toEqual([
      'Set status…WEB-42',
      'Set priority…WEB-42',
      'Assign to…WEB-42',
      'Assign to meWEB-42',
      'Add labels…WEB-42',
    ]);
    await user.keyboard('assign to me{Enter}');
    expect(mutate).toHaveBeenCalledWith('issue.set_assignee', { issue_id: ISSUE, assignee_id: ANA });
  });
});
