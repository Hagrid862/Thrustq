// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../lib/api/client';
import { id, rows } from '../lib/local-db/testing';
import { StoreProvider } from '../lib/store/hooks';
import { ANA, BEN, CAL, OTHER_TEAM, sidebarRows, sidebarStore, TEAM } from '../lib/store/sidebar-fixture';
import { Store } from '../lib/store/store';
import type { MutationOutcome, SyncEngine } from '../lib/sync/engine';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import { SyncStatusTracker } from '../lib/sync/status';
import { findPicker } from '../lib/testing/overlay';
import { setViewportWidth } from '../lib/testing/viewport';
import { toast } from '../lib/toast';
import { AppShell } from './app-shell';
import { TeamSettings } from './team-settings';

vi.mock('next/navigation', () => ({
  usePathname: () => `/acme/team/${TEAM}/settings`,
  useParams: () => ({ workspace: 'acme' }),
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock('../lib/api/client', () => ({ api: vi.fn() }));
// The automations section asks the API itself; `team-git-automation.test.tsx` covers it.
vi.mock('./team-git-automation', () => ({ TeamGitAutomation: () => <div data-testid="git-automations" /> }));
vi.mock('../lib/toast', () => ({ toast: vi.fn() }));
vi.mock('../lib/report-error', () => ({ safeReportError: vi.fn() }));

const WORKSPACE = sidebarRows.workspace[0]?.id as string;
const IMPACT = { lostProjects: 3, unassignedIssues: 12 };
const applied: MutationOutcome = { status: 'applied', result: {} };
const rejected = (code: string) => ({ status: 'rejected', code, message: code }) as unknown as MutationOutcome;

type Setup = {
  userId?: string;
  store?: Store;
  teamId?: string;
  online?: boolean;
  hasCopy?: boolean;
  answer?: MutationOutcome | Promise<MutationOutcome>;
};

function setup({
  userId = ANA,
  store = sidebarStore(),
  teamId = TEAM,
  online = true,
  hasCopy = true,
  answer = applied,
}: Setup = {}) {
  const tracker = new SyncStatusTracker({ online, hasCopy, catchingUp: false });
  const mutate = vi.fn(async () => ({ mutationId: 'm1', settled: Promise.resolve(answer) }));
  const engine = {
    mutate,
    getStatus: () => tracker.get(),
    subscribeStatus: (listener: () => void) => tracker.subscribe(listener),
  } as unknown as SyncEngine;
  const user = userEvent.setup();
  render(
    <StoreProvider store={store}>
      <SyncIdentityProvider value={{ userId, workspaceId: WORKSPACE }}>
        <SyncEngineProvider value={engine}>
          <AppShell sidebar={null} sidebarCollapsed={false} sidebarWidth={null}>
            <TeamSettings teamId={teamId} />
          </AppShell>
        </SyncEngineProvider>
      </SyncIdentityProvider>
    </StoreProvider>,
  );
  return { user, store, mutate, tracker };
}

const nameField = () => screen.getByRole('textbox', { name: 'Team name' }) as HTMLInputElement;
const save = () => screen.getByRole('button', { name: /^Sav/ });
const members = () => screen.getByRole('list', { name: 'Team members' });
const row = (name: string) => within(members()).getByText(name).closest('li') as HTMLElement;

describe('TeamSettings', () => {
  beforeEach(() => {
    setViewportWidth(1440);
    vi.mocked(api).mockResolvedValue(IMPACT as never);
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  describe('who sees it', () => {
    it('shows an owner the team name and its members under the page title', () => {
      setup();
      expect(screen.getByRole('heading', { level: 1, name: /Team settings$/ })).toBeDefined();
      // The breadcrumb names the team, and leads back to it.
      expect(screen.getByRole('link', { name: 'Web' }).getAttribute('href')).toBe(`/acme/team/${TEAM}`);
      expect(nameField().value).toBe('Web');
      // Ben is in Web; Dee is in it too but left the workspace.
      expect(
        within(members())
          .getAllByRole('listitem')
          .map((item) => item.textContent),
      ).toEqual([expect.stringContaining('Ben')]);
      expect(row('Ben').textContent).toContain('ben@example.com');
      expect(row('Ben').textContent).toContain('Member');
    });

    it('is Not found for a member, even of this team', () => {
      setup({ userId: BEN });
      expect(screen.getByRole('main').textContent).toContain('Not found');
      expect(screen.getByRole('link', { name: 'Go to My issues' }).getAttribute('href')).toBe('/acme/my-issues');
      expect(screen.queryByRole('textbox')).toBeNull();
    });

    it('is Not found for an owner when the team is not in the local copy', () => {
      setup({ teamId: id('b9') });
      expect(screen.getByRole('main').textContent).toContain('Not found');
    });

    it('waits, with the skeleton, while the copy has not said who the person is or has no first pull', () => {
      setup({ userId: id('a9'), hasCopy: false });
      expect(screen.queryByRole('textbox')).toBeNull();
      expect(screen.getByRole('main').textContent).not.toContain('Not found');
      expect(screen.getByRole('main').querySelector('[aria-busy="true"]')).not.toBeNull();
      cleanup();
      setup({ teamId: id('b9'), hasCopy: false });
      expect(screen.getByRole('main').textContent).not.toContain('Not found');
    });

    it('waits while the local copy is loading', () => {
      setup({ store: new Store() });
      expect(screen.getByRole('main').querySelector('[aria-busy="true"]')).not.toBeNull();
    });
  });

  describe('renaming', () => {
    it('sends team.rename with the new name, then confirms with a toast', async () => {
      const { user, mutate } = setup();
      expect(save().getAttribute('aria-disabled')).toBe('true');
      await user.clear(nameField());
      await user.type(nameField(), ' Platform ');
      await user.click(save());
      expect(mutate).toHaveBeenCalledExactlyOnceWith('team.rename', { team_id: TEAM, name: 'Platform' });
      await waitFor(() => expect(toast).toHaveBeenCalledWith('Team renamed'));
    });

    it('says what is wrong with the name and keeps focus in the field', async () => {
      const { user, mutate } = setup();
      await user.clear(nameField());
      await user.type(nameField(), '   ');
      await user.click(save());
      expect(mutate).not.toHaveBeenCalled();
      expect(screen.getByText('Enter a name for the team.')).toBeDefined();
      expect(document.activeElement).toBe(nameField());
    });

    it('announces a refusal under the button', async () => {
      const { user } = setup({ answer: rejected('forbidden') });
      await user.type(nameField(), '!');
      await user.click(save());
      expect((await screen.findByRole('alert')).textContent).toBe('Only owners and admins can rename a team.');
    });

    it('is disabled offline with "Needs a connection"', async () => {
      const { user, mutate } = setup({ online: false });
      await user.type(nameField(), '!');
      expect(save().getAttribute('aria-disabled')).toBe('true');
      expect(screen.getAllByText('Needs a connection').length).toBeGreaterThan(0);
      await user.click(save());
      expect(mutate).not.toHaveBeenCalled();
    });
  });

  describe('adding a member', () => {
    const open = async (user: ReturnType<typeof userEvent.setup>) => {
      await user.click(screen.getByRole('button', { name: 'Add member' }));
      return findPicker('Add member');
    };

    it('offers the current workspace members who are not in the team', async () => {
      const { user } = setup();
      const list = await open(user);
      // Ben is in the team and Dee left the workspace.
      expect(
        within(list)
          .getAllByRole('option')
          .map((option) => option.textContent),
      ).toEqual([expect.stringContaining('Ana'), expect.stringContaining('Cal')]);
    });

    it('sends team_member.add for the picked person and confirms with a toast', async () => {
      const { user, mutate } = setup();
      const list = await open(user);
      await user.click(within(list).getByRole('option', { name: 'Cal' }));
      expect(mutate).toHaveBeenCalledExactlyOnceWith('team_member.add', { team_id: TEAM, user_id: CAL });
      await waitFor(() => expect(toast).toHaveBeenCalledWith('Cal was added to Web.'));
    });

    it('does not offer the person again while the pull has not brought the row, but again once removed', async () => {
      const { user, store } = setup();
      const list = await open(user);
      await user.click(within(list).getByRole('option', { name: 'Cal' }));
      await waitFor(() => expect(toast).toHaveBeenCalledWith('Cal was added to Web.'));
      await open(user);
      expect(screen.queryByRole('option', { name: /Cal/ })).toBeNull();
      await user.keyboard('{Escape}');
      act(() => store.batch((tx) => tx.putConfirmed('team_member', { ...rows.teamMember(id('b8')), user_id: CAL })));
      await waitFor(() => expect(within(members()).getByText('Cal')).toBeDefined());
      act(() => store.batch((tx) => tx.deleteConfirmed('team_member', id('b8'))));
      await waitFor(() => expect(within(members()).queryByText('Cal')).toBeNull());
      await open(user);
      expect(screen.getByRole('option', { name: /Cal/ })).toBeDefined();
    });

    it('offers the person again after a removal even when the row arrived before the outcome settled', async () => {
      let settle: (outcome: MutationOutcome) => void = () => {};
      const { user, store } = setup({ answer: new Promise<MutationOutcome>((resolve) => (settle = resolve)) });
      const list = await open(user);
      await user.click(within(list).getByRole('option', { name: 'Cal' }));
      act(() => store.batch((tx) => tx.putConfirmed('team_member', { ...rows.teamMember(id('b8')), user_id: CAL })));
      await act(async () => settle(applied));
      await waitFor(() => expect(toast).toHaveBeenCalledWith('Cal was added to Web.'));
      act(() => store.batch((tx) => tx.deleteConfirmed('team_member', id('b8'))));
      await waitFor(() => expect(within(members()).queryByText('Cal')).toBeNull());
      await open(user);
      expect(screen.getByRole('option', { name: /Cal/ })).toBeDefined();
    });

    it('shows the new member once the pull brings the row', async () => {
      const { user, store } = setup();
      expect(within(members()).queryByText('Cal')).toBeNull();
      await open(user);
      act(() => store.batch((tx) => tx.putConfirmed('team_member', { ...rows.teamMember(id('b8')), user_id: CAL })));
      await waitFor(() => expect(within(members()).getByText('Cal')).toBeDefined());
    });

    it('explains a refusal in a toast', async () => {
      const { user } = setup({ answer: rejected('membership_invalid') });
      const list = await open(user);
      await user.click(within(list).getByRole('option', { name: 'Cal' }));
      await waitFor(() => expect(toast).toHaveBeenCalledWith('Cal is no longer in the workspace.'));
    });

    it('is disabled offline with "Needs a connection" and does not open', async () => {
      const { user, mutate } = setup({ online: false });
      const button = screen.getByRole('button', { name: 'Add member' });
      expect(button.getAttribute('aria-disabled')).toBe('true');
      await user.click(button);
      expect(screen.queryByRole('listbox')).toBeNull();
      expect(mutate).not.toHaveBeenCalled();
      await user.hover(button);
      expect((await screen.findByRole('tooltip')).textContent).toContain('Needs a connection');
    });
  });

  describe('removing a member', () => {
    async function openDialog(user: ReturnType<typeof userEvent.setup>) {
      await user.click(within(row('Ben')).getByRole('button', { name: 'More for Ben' }));
      await user.click(await screen.findByRole('menuitem', { name: 'Remove Ben' }));
      return screen.findByRole('alertdialog', { name: 'Remove Ben from the team?' });
    }

    it('puts focus on the list heading once the last row is gone, not on the body', async () => {
      const { user, store } = setup();
      const dialog = await openDialog(user);
      await within(dialog).findByText(/will lose access to 3 projects/);
      await user.click(within(dialog).getByRole('button', { name: 'Remove Ben' }));
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
      const gone = sidebarRows.team_member.find((m) => m.user_id === BEN && m.team_id === TEAM);
      act(() => store.batch((tx) => tx.deleteConfirmed('team_member', gone?.id as string)));
      await waitFor(() =>
        expect(document.activeElement).toBe(screen.getByRole('heading', { level: 2, name: 'Members' })),
      );
    });

    it('leaves focus on blank space when the person went there before someone else removed the row', async () => {
      const { user, store } = setup();
      within(row('Ben')).getByRole('button', { name: 'More for Ben' }).focus();
      await user.click(document.body);
      const gone = sidebarRows.team_member.find((m) => m.user_id === BEN && m.team_id === TEAM);
      act(() => store.batch((tx) => tx.deleteConfirmed('team_member', gone?.id as string)));
      await act(() => new Promise((resolve) => setTimeout(resolve, 30)));
      expect(screen.queryByRole('button', { name: 'More for Ben' })).toBeNull();
      expect(document.activeElement).toBe(document.body);
    });

    it('asks the team endpoint what the person would lose and shows the numbers', async () => {
      const { user } = setup();
      const dialog = await openDialog(user);
      expect(api).toHaveBeenCalledWith('get', '/api/teams/{teamId}/members/{userId}/removal-impact', {
        path: { teamId: TEAM, userId: BEN },
        signal: expect.any(AbortSignal),
      });
      await within(dialog).findByText(
        'Ben will lose access to 3 projects of this team. 12 issues assigned to Ben will be unassigned.',
      );
    });

    it('starts on Cancel, then removes with team_member.remove once the numbers are in', async () => {
      const { user, mutate } = setup();
      const dialog = await openDialog(user);
      await waitFor(() => expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Cancel' })));
      await within(dialog).findByText(/will lose access to 3 projects/);
      await user.click(within(dialog).getByRole('button', { name: 'Remove Ben' }));
      expect(mutate).toHaveBeenCalledExactlyOnceWith('team_member.remove', { team_id: TEAM, user_id: BEN });
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
      expect(toast).toHaveBeenCalledWith('Ben was removed from Web.');
    });

    it('does not remove before the impact is known, nor when it could not be loaded', async () => {
      vi.mocked(api).mockRejectedValue(new Error('boom'));
      const { user, mutate } = setup();
      const dialog = await openDialog(user);
      await within(dialog).findByText('Couldn’t check what Ben will lose.');
      await user.click(within(dialog).getByRole('button', { name: 'Remove Ben' }));
      expect(mutate).not.toHaveBeenCalled();
    });

    it('stays open with a notice when the server refuses it', async () => {
      const { user } = setup({ answer: rejected('not_found') });
      const dialog = await openDialog(user);
      await within(dialog).findByText(/will lose access/);
      await user.click(within(dialog).getByRole('button', { name: 'Remove Ben' }));
      await waitFor(() =>
        expect(toast).toHaveBeenCalledWith('This team no longer exists, or you can no longer see it.'),
      );
      expect(screen.getByRole('alertdialog')).toBeDefined();
    });

    it('closes with a notice when the connection drops after Confirm', async () => {
      const { user, tracker } = setup({ answer: new Promise(() => {}) as never });
      const dialog = await openDialog(user);
      await within(dialog).findByText(/will lose access/);
      await user.click(within(dialog).getByRole('button', { name: 'Remove Ben' }));
      act(() => tracker.update({ online: false }));
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
      expect(toast).toHaveBeenCalledWith('Ben will be removed when the connection is back.');
    });

    it('is disabled offline with "Needs a connection"', async () => {
      const { user } = setup({ online: false });
      await user.click(within(row('Ben')).getByRole('button', { name: 'More for Ben' }));
      const item = await screen.findByRole('menuitem', { name: 'Remove Ben' });
      expect(item.getAttribute('aria-disabled')).toBe('true');
      expect(item.getAttribute('aria-description')).toBe('Needs a connection');
      await user.click(item);
      expect(screen.queryByRole('alertdialog')).toBeNull();
      expect(api).not.toHaveBeenCalled();
    });

    it('works from the keyboard: Enter opens the menu and the dialog, Esc returns focus to "⋯"', async () => {
      const { user, mutate } = setup();
      const more = within(row('Ben')).getByRole('button', { name: 'More for Ben' });
      more.focus();
      await user.keyboard('{Enter}');
      await waitFor(() => expect(document.activeElement?.textContent).toBe('Remove Ben'));
      await user.keyboard('{Enter}');
      const dialog = await screen.findByRole('alertdialog', { name: 'Remove Ben from the team?' });
      await waitFor(() => expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Cancel' })));
      await user.keyboard('{Escape}');
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull(), { timeout: 3000 });
      await waitFor(() => expect(document.activeElement).toBe(more));
      expect(mutate).not.toHaveBeenCalled();
    });
  });

  it('shows an empty line for a team without members', () => {
    // Apps has only Ana, who is an owner and so is listed; remove her row to get an empty team.
    const store = sidebarStore();
    store.batch((tx) => tx.deleteConfirmed('team_member', id('b5')));
    setup({ store, teamId: OTHER_TEAM });
    expect(screen.getByText('No one is in this team yet.')).toBeDefined();
  });
});

describe('TeamSettings for admins and access (#715)', () => {
  beforeEach(() => {
    setViewportWidth(1440);
    vi.mocked(api).mockResolvedValue(IMPACT as never);
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('opens for an admin, without the git automations', () => {
    setup({
      userId: BEN,
      store: sidebarStore({
        workspace_member: sidebarRows.workspace_member.map((row) =>
          row.user_id === BEN ? { ...row, role: 'admin' as const } : row,
        ),
      }),
    });
    expect(nameField().value).toBe('Web');
    expect(screen.queryByTestId('git-automations')).toBeNull();
  });

  it('asks, then makes the team public', async () => {
    const { user, mutate } = setup();
    expect(screen.getByTestId('git-automations')).toBeDefined();
    await user.click(screen.getByRole('radio', { name: 'Public' }));
    const dialog = await screen.findByRole('dialog', { name: 'Make Web public?' });
    expect(mutate).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Make public' }));
    expect(mutate).toHaveBeenCalledWith('team.set_access', { team_id: TEAM, access: 'public' });
  });

  it('makes the team a sub-team, and says why the server refused', async () => {
    const { user, mutate } = setup({
      answer: { status: 'rejected', code: 'invalid_team', message: 'A sub-team can’t have sub-teams' } as never,
    });
    await user.click(screen.getByRole('button', { name: 'Parent team: No parent team' }));
    await user.click(await screen.findByRole('option', { name: 'Apps' }));
    expect(mutate).toHaveBeenCalledWith('team.set_parent', { team_id: TEAM, parent_id: OTHER_TEAM });
    expect(await screen.findByText('A sub-team can’t have sub-teams.')).toBeDefined();
  });
});
