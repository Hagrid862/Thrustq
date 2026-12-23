// @vitest-environment jsdom
/**
 * The default shortcuts in every scope (#123, success criterion 5: every Must issue action works without a mouse).
 * One real screen per scope, driven by keys only: the project list, My issues, a team's list, the board and the
 * issue view. `C` creates an issue from each of them; `J` / `K`, `Enter` and the arrows move and open where there is
 * a selection; `S P A L` open the four pickers and `I` assigns to you. The rules a scope has of its own are stated
 * where they differ (My issues has no assignee cell, so `A` declines there). `⌘Enter` and `Tab` are the dialog's
 * (create-issue-dialog tests), `⌘\` the sidebar's (sidebar-provider tests) and `Esc` the issue view's (escape-back).
 */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { id, WEB } from '../lib/local-db/testing';
import { StoreProvider } from '../lib/store/hooks';
import { ISSUE, issueStore } from '../lib/store/issue-fixture';
import { listStore } from '../lib/store/list-fixture';
import { ANA, BEN } from '../lib/store/sidebar-fixture';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import { setViewportWidth } from '../lib/testing/viewport';
import { clearSelectionMemory } from '../lib/use-selection';
import { CommandMenuProvider } from './command-menu-provider';
import { CreateIssueProvider } from './create-issue-provider';
import { fakeEngine, IDLE } from './issue-picker-testing';
import { IssueView } from './issue-view';
import { loadIssueBoard } from './lazy-issue-board';
import { MyIssuesView } from './my-issues-view';
import { ProjectBoard } from './project-board';
import { ProjectIssueList } from './project-issue-list';
import { SidebarProvider } from './sidebar-provider';
import { TeamView } from './team-view';

vi.mock('next/navigation', () => ({
  useParams: () => ({ workspace: 'acme' }),
  usePathname: () => '/acme/project/WEB',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

const TEAM = listStore().rows('team')[0]?.id as string;

type Scope = {
  name: string;
  /** The person, so the issue the keys act on is somebody else's (`I` has something to do) or theirs. */
  userId: string;
  screen: ReactNode;
  /** The title of the issue the keys act on. */
  target: string;
  /** Whether the scope has the assignee and label cells the pickers anchor to. */
  assignee: boolean;
  /** Whether `I` has something to do for `target`: not in My issues, where every issue is already yours. */
  assignsToMe: boolean;
  /** The address `Enter` opens for `target`. */
  opens: string;
};

const scopes: Scope[] = [
  {
    name: 'the project list',
    userId: BEN,
    screen: <ProjectIssueList projectId={WEB} workspace="acme" />,
    target: 'Plan the quarter',
    assignee: true,
    assignsToMe: true,
    opens: '/acme/issue/WEB-2',
  },
  {
    name: 'My issues',
    userId: BEN,
    screen: <MyIssuesView workspace="acme" />,
    target: 'Fix the login',
    assignee: false,
    assignsToMe: false,
    opens: '/acme/issue/WEB-1',
  },
  {
    name: 'a team’s list',
    userId: BEN,
    screen: <TeamView workspace="acme" teamId={TEAM} />,
    target: 'Plan the quarter',
    assignee: true,
    assignsToMe: true,
    opens: '/acme/issue/WEB-2',
  },
  {
    name: 'the board',
    userId: BEN,
    screen: <ProjectBoard projectId={WEB} workspace="acme" />,
    target: 'Plan the quarter',
    assignee: true,
    assignsToMe: true,
    opens: '/acme/issue/WEB-2',
  },
];

// The board is loaded on demand; a key pressed before it is there has nothing to select (lazy-issue-board.test.tsx).
beforeAll(() => loadIssueBoard());

beforeEach(() => {
  window.history.replaceState(null, '', '/acme/project/WEB');
  setViewportWidth(1440);
  clearSelectionMemory();
});
afterEach(cleanup);

/** The row or card with this title is the selection (`data-selected`), pressing `J` until it is. */
async function select(user: ReturnType<typeof userEvent.setup>, title: string) {
  for (let step = 0; step < 6; step += 1) {
    await user.keyboard('j');
    const current = document.querySelector('[data-selected]');
    if (current?.textContent?.includes(title)) return;
  }
  throw new Error(
    `"${title}" never became the selection; it is ${document.querySelector('[data-selected]')?.textContent}`,
  );
}

describe.each(scopes)('shortcuts in $name', ({ userId, screen: view, target, assignee, assignsToMe, opens }) => {
  const setup = () => {
    const user = userEvent.setup();
    const fake = fakeEngine(undefined, IDLE);
    render(
      <SidebarProvider initialCollapsed={false} initialWidth={null}>
        <StoreProvider store={listStore()}>
          <SyncIdentityProvider value={{ userId, workspaceId: id('1') }}>
            <SyncEngineProvider value={fake.engine}>
              <CreateIssueProvider workspace="acme">
                <CommandMenuProvider>{view}</CommandMenuProvider>
              </CreateIssueProvider>
            </SyncEngineProvider>
          </SyncIdentityProvider>
        </StoreProvider>
      </SidebarProvider>,
    );
    return { user, mutate: fake.mutate };
  };

  it('C opens quick create', async () => {
    const { user } = setup();
    await user.keyboard('c');
    expect(await screen.findByRole('dialog', { name: /create issue/i })).toBeTruthy();
  });

  it('J moves the selection onto an issue', async () => {
    const { user } = setup();
    await select(user, target);
    expect(document.querySelector('[data-selected]')?.textContent).toContain(target);
  });

  it.each([
    ['S', 's', 'Change status'],
    ['P', 'p', 'Change priority'],
    ['L', 'l', 'Add labels'],
  ])('%s opens the picker of the selected issue', async (_key, key, picker) => {
    const { user } = setup();
    await select(user, target);
    await user.keyboard(key);
    expect(await screen.findByRole('listbox', { name: picker })).toBeTruthy();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
  });

  it(assignee ? 'A opens the assignee picker' : 'A declines where the list has no assignee cell', async () => {
    const { user } = setup();
    await select(user, target);
    await user.keyboard('a');
    if (assignee) {
      expect(await screen.findByRole('listbox', { name: 'Assign to' })).toBeTruthy();
    } else {
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(screen.queryByRole('listbox')).toBeNull();
    }
  });

  it('is quiet while a picker is open: C does not open quick create over it', async () => {
    const { user } = setup();
    await select(user, target);
    await user.keyboard('s');
    await screen.findByRole('listbox', { name: 'Change status' });
    await user.keyboard('c');
    expect(screen.queryByRole('dialog', { name: /create issue/i })).toBeNull();
  });

  it(
    assignsToMe ? 'I assigns the selected issue to you' : 'I does nothing for an issue that is already yours',
    async () => {
      const { user, mutate } = setup();
      await select(user, target);
      await user.keyboard('i');
      if (assignsToMe) {
        await waitFor(() => expect(mutate).toHaveBeenCalledTimes(1));
        expect(mutate).toHaveBeenCalledWith('issue.set_assignee', {
          issue_id: expect.any(String),
          assignee_id: userId,
        });
      } else {
        expect(mutate).not.toHaveBeenCalled();
      }
    },
  );

  it('⌘K lists the actions of the selected issue, so every issue action has a path without a mouse', async () => {
    const { user } = setup();
    await select(user, target);
    await user.keyboard('{Control>}k{/Control}');
    const menu = await screen.findByRole('dialog', { name: 'Command menu' });
    const titles = within(menu)
      .getAllByRole('option')
      .map((option) => option.textContent);
    // Add labels… is listed only in a workspace that has labels; this fixture has none (`L` is tested above).
    for (const action of ['Set status…', 'Set priority…', 'Assign to…']) {
      expect(titles.some((text) => text?.includes(action))).toBe(true);
    }
  });

  it('Enter opens the selected issue', async () => {
    const { user } = setup();
    await select(user, target);
    const opened: string[] = [];
    const record = (event: MouseEvent) => {
      const link = (event.target as Element).closest('a');
      if (link) opened.push(link.getAttribute('href') ?? '');
      event.preventDefault();
    };
    document.addEventListener('click', record, true);
    await user.keyboard('{Enter}');
    document.removeEventListener('click', record, true);
    expect(opened).toEqual([opens]);
  });
});

describe('the arrows on the board', () => {
  it('move between columns and cards, like J and K inside one', async () => {
    const user = userEvent.setup();
    const fake = fakeEngine(undefined, IDLE);
    render(
      <StoreProvider store={listStore()}>
        <SyncIdentityProvider value={{ userId: BEN, workspaceId: id('1') }}>
          <SyncEngineProvider value={fake.engine}>
            <CreateIssueProvider workspace="acme">
              <ProjectBoard projectId={WEB} workspace="acme" />
            </CreateIssueProvider>
          </SyncEngineProvider>
        </SyncIdentityProvider>
      </StoreProvider>,
    );
    const selected = () => document.querySelector('[data-selected]')?.textContent ?? '';
    await user.keyboard('{ArrowDown}');
    // Todo comes before In Progress in the columns: the first card is Todo's.
    expect(selected()).toContain('Plan the quarter');
    await user.keyboard('{ArrowRight}');
    expect(selected()).toContain('Fix the login');
    await user.keyboard('{ArrowLeft}');
    expect(selected()).toContain('Plan the quarter');
  });
});

describe('shortcuts in the issue view', () => {
  const setup = (userId = ANA) => {
    const user = userEvent.setup();
    const fake = fakeEngine(undefined, IDLE);
    render(
      <SidebarProvider initialCollapsed={false} initialWidth={null}>
        <StoreProvider store={issueStore()}>
          <SyncIdentityProvider value={{ userId, workspaceId: id('1') }}>
            <SyncEngineProvider value={fake.engine}>
              <CreateIssueProvider workspace="acme">
                <IssueView workspace="acme" issueRef="WEB-42" />
              </CreateIssueProvider>
            </SyncEngineProvider>
          </SyncIdentityProvider>
        </StoreProvider>
      </SidebarProvider>,
    );
    return { user, mutate: fake.mutate };
  };

  it('C opens quick create', async () => {
    const { user } = setup();
    await user.keyboard('c');
    expect(await screen.findByRole('dialog', { name: /create issue/i })).toBeTruthy();
  });

  it.each([
    ['S', 's', 'Change status'],
    ['P', 'p', 'Change priority'],
    ['A', 'a', 'Assign to'],
    ['L', 'l', 'Add labels'],
  ])('%s opens its picker on the open issue', async (_key, key, picker) => {
    const { user } = setup();
    await user.keyboard(key);
    expect(await screen.findByRole('listbox', { name: picker })).toBeTruthy();
  });

  it('I assigns the open issue to you', async () => {
    const { user, mutate } = setup();
    await user.keyboard('i');
    expect(mutate).toHaveBeenCalledWith('issue.set_assignee', { issue_id: ISSUE, assignee_id: ANA });
  });
});
