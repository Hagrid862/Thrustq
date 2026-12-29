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
import { commandTitles } from '../lib/testing/command-menu';
import { setViewportWidth } from '../lib/testing/viewport';
import { clearSelectionMemory } from '../lib/use-selection';
import { WorkspaceCommands } from './command-menu-navigation';
import { CommandMenuProvider } from './command-menu-provider';
import { fakeEngine } from './issue-picker-testing';
import { IssueView } from './issue-view';
import { ProjectIssueList } from './project-issue-list';

const navigation = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock('next/navigation', () => ({
  useParams: () => ({ workspace: 'acme' }),
  useRouter: () => navigation,
  usePathname: () => '/acme',
}));
vi.mock('./create-issue-provider', () => ({ useCreateIssue: () => ({ open: vi.fn() }) }));

function setup(screenUnderTest: 'list' | 'issue') {
  const fake = fakeEngine();
  const user = userEvent.setup();
  render(
    <StoreProvider store={issueStore()}>
      <SyncIdentityProvider value={{ userId: ANA, workspaceId: id('1') }}>
        <SyncEngineProvider value={fake.engine}>
          <CommandMenuProvider>
            <WorkspaceCommands workspace="acme" />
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
const titles = commandTitles;

beforeEach(() => {
  setViewportWidth(1440);
  clearSelectionMemory();
  navigation.push.mockReset();
});
afterEach(cleanup);

describe('issue actions in the command menu, by context', () => {
  it('lists nothing for a list with no row selected', async () => {
    const { user } = setup('list');
    await open(user);
    expect(titles().join(' ')).not.toContain('Set status');
    expect(titles()[0]).toBe('Create issue');
  });

  it('acts on the keyboard-selected row of a list, and keeps the selection on it', async () => {
    const { user, mutate } = setup('list');
    await user.keyboard('j');
    await open(user);
    expect(titles()[0]).toBe('WEB-42 Set status…');
    await user.keyboard('priority{Enter}high{Enter}');
    expect(mutate).toHaveBeenCalledWith('issue.set_priority', { issue_id: ISSUE, priority: 'high' });
    // Focus is back on the row it came from.
    await waitFor(() => expect(document.activeElement?.getAttribute('data-issue-id')).toBe(ISSUE));
  });

  it('acts on the open issue', async () => {
    const { user, mutate } = setup('issue');
    await open(user);
    // The issue's actions come first, then what every page has.
    expect(titles().slice(0, 24)).toEqual([
      'WEB-42 Set status…',
      'WEB-42 Set priority…',
      'WEB-42 Assign to…',
      'WEB-42 Assign to me',
      'WEB-42 Add labels…',
      'WEB-42 Set due date…',
      'WEB-42 Move to project…',
      'WEB-42 Unsubscribe',
      'WEB-42 Remind me…',
      'WEB-42 Mark as blocked by…',
      'WEB-42 Mark as blocking…',
      'WEB-42 Relate to…',
      'WEB-42 Mark as duplicate of…',
      'WEB-42 Set parent…',
      'WEB-42 Duplicate issue',
      'WEB-42 Archive issue',
      'WEB-42 Delete issue…',
      'WEB-42 Copy issue ID',
      'WEB-42 Copy link',
      'WEB-42 Copy git branch name',
      'WEB-42 Copy as Markdown',
      'WEB-42 Copy prompt',
      'Comment',
      'Create issue',
    ]);
    await user.keyboard('assign to me{Enter}');
    expect(mutate).toHaveBeenCalledWith('issue.set_assignee', { issue_id: ISSUE, assignee_id: ANA });
  });

  it('has a Comment command that puts focus in the comment box, so a comment needs no mouse (F13)', async () => {
    const { user } = setup('issue');
    await open(user);
    await user.keyboard('comm{Enter}');
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Add a comment' })));
    expect(screen.queryByRole('dialog', { name: 'Command menu' })).toBeNull();
  });

  it('goes to My issues for "my" instead of assigning the open issue to you', async () => {
    const { user, mutate } = setup('issue');
    await open(user);
    await user.keyboard('my');
    expect(titles()).toEqual(['Go to My issues']);
    await user.keyboard('{Enter}');
    expect(navigation.push).toHaveBeenCalledWith('/acme/my-issues');
    expect(mutate).not.toHaveBeenCalled();
  });

  it('does not match an issue action by the ID shown before it', async () => {
    const { user, mutate } = setup('issue');
    await open(user);
    await user.keyboard('web');
    expect(titles().join(' ')).not.toContain('Set status');
    await user.keyboard('{Enter}');
    expect(mutate).not.toHaveBeenCalled();
    expect(navigation.push).toHaveBeenCalled();
  });
});
