// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../lib/api/client';
import { id, rows, TEAM } from '../lib/local-db/testing';
import { StoreProvider } from '../lib/store/hooks';
import { ANA, BEN, CAL, SECURITY, sidebarRows, WEBSITE } from '../lib/store/sidebar-fixture';
import { Store } from '../lib/store/store';
import type { MutationOutcome, SyncEngine } from '../lib/sync/engine';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import { SyncStatusTracker } from '../lib/sync/status';
import { setViewportWidth } from '../lib/testing/viewport';
import { toast } from '../lib/toast';
import { AppShell } from './app-shell';
import { ProjectSettings } from './project-settings';

const { push } = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock('next/navigation', () => ({
  usePathname: () => '/acme/project/SITE/settings',
  useParams: () => ({ workspace: 'acme' }),
  useRouter: () => ({ push }),
}));
vi.mock('../lib/api/client', () => ({ api: vi.fn() }));
vi.mock('../lib/toast', () => ({ toast: vi.fn() }));
vi.mock('../lib/report-error', () => ({ safeReportError: vi.fn() }));

const WORKSPACE = sidebarRows.workspace[0]?.id as string;
const IMPACT = { lostAccessUserIds: [BEN], unassignedIssues: 5 };
const applied: MutationOutcome = { status: 'applied', result: {} };
const rejected = (code: string) => ({ status: 'rejected', code, message: code }) as unknown as MutationOutcome;

/** Ana owns the workspace; Ben and Dee (who left) are in the Web team; Cal is in the workspace and the team too. */
function storeWithCalInTeam(): Store {
  const store = new Store();
  store.batch((tx) => {
    tx.replaceConfirmed({
      ...sidebarRows,
      team_member: [...sidebarRows.team_member, { ...rows.teamMember(id('b6')), user_id: CAL }],
      issue: [
        { ...rows.issue(id('d1'), SECURITY, 1), assignee_id: BEN },
        { ...rows.issue(id('d2'), SECURITY, 2), assignee_id: BEN, status: 'done' },
        { ...rows.issue(id('d3'), SECURITY, 3), assignee_id: ANA },
      ],
    });
    tx.setStatus('ready');
  });
  return store;
}

type Setup = {
  userId?: string;
  store?: Store;
  prefix?: string;
  online?: boolean;
  hasCopy?: boolean;
  answer?: MutationOutcome | Promise<MutationOutcome>;
};

function setup({
  userId = ANA,
  store = storeWithCalInTeam(),
  prefix = 'SITE',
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
            <ProjectSettings prefix={prefix} />
          </AppShell>
        </SyncEngineProvider>
      </SyncIdentityProvider>
    </StoreProvider>,
  );
  return { user, store, mutate, tracker };
}

const nameField = () => screen.getByRole('textbox', { name: 'Project name' }) as HTMLInputElement;
const save = () => screen.getByRole('button', { name: /^Sav/ });
const members = () => screen.getByRole('list', { name: 'Project members' });
const row = (name: string) => within(members()).getByText(name).closest('li') as HTMLElement;
const accessGroup = () => screen.getByRole('radiogroup', { name: 'Access' });

describe('ProjectSettings', () => {
  beforeEach(() => {
    setViewportWidth(1440);
    vi.mocked(api).mockResolvedValue(IMPACT as never);
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  describe('who sees it', () => {
    it('shows an owner the name, the prefix and the access under the page title', () => {
      setup();
      expect(screen.getByRole('heading', { level: 1, name: /Project settings$/ })).toBeDefined();
      // The breadcrumb names the project.
      expect(screen.getByRole('link', { name: 'Website' })).toBeDefined();
      expect(nameField().value).toBe('Website');
      expect(within(accessGroup()).getByRole('radio', { name: 'Public' })).toHaveProperty('checked', true);
      expect(screen.getByText('Everyone in Web can see this project.')).toBeDefined();
    });

    it('is Not found for a member, even of this project', () => {
      setup({ userId: BEN });
      expect(screen.getByRole('main').textContent).toContain('Not found');
      expect(screen.queryByRole('textbox')).toBeNull();
    });

    it('is Not found for an owner when the prefix is not in the local copy', () => {
      setup({ prefix: 'NOPE' });
      expect(screen.getByRole('main').textContent).toContain('Not found');
    });

    it('waits, with the skeleton, while the copy has not said who the person is or has no first pull', () => {
      setup({ userId: id('a9'), hasCopy: false });
      expect(screen.queryByRole('textbox')).toBeNull();
      expect(screen.getByRole('main').textContent).not.toContain('Not found');
      expect(screen.getByRole('main').querySelector('[aria-busy="true"]')).not.toBeNull();
      cleanup();
      setup({ prefix: 'NOPE', hasCopy: false });
      expect(screen.getByRole('main').textContent).not.toContain('Not found');
    });

    it('waits while the local copy is loading', () => {
      setup({ store: new Store() });
      expect(screen.getByRole('main').querySelector('[aria-busy="true"]')).not.toBeNull();
    });
  });

  describe('the prefix and the Triage project', () => {
    it('shows the prefix read-only', () => {
      setup();
      // Text, not a field: there is nothing to type into.
      expect(screen.getByText('Prefix').nextElementSibling?.textContent).toBe('SITE');
      expect(screen.queryByRole('textbox', { name: 'Prefix' })).toBeNull();
      expect(screen.getByText(/can't be changed after the project is created/)).toBeDefined();
    });

    it('has no access toggle for the Triage project, which is always public', () => {
      setup({ prefix: 'WEB' });
      expect(nameField().value).toBe('Triage');
      expect(screen.queryByRole('radiogroup')).toBeNull();
      expect(screen.getByText('The Triage project is always public. Everyone in Web can see it.')).toBeDefined();
      expect(screen.queryByRole('list', { name: 'Project members' })).toBeNull();
    });
  });

  describe('renaming', () => {
    it('sends project.rename with the new name, then confirms with a toast', async () => {
      const { user, mutate } = setup();
      expect(save().getAttribute('aria-disabled')).toBe('true');
      await user.clear(nameField());
      await user.type(nameField(), ' Site ');
      await user.click(save());
      expect(mutate).toHaveBeenCalledExactlyOnceWith('project.rename', { project_id: WEBSITE, name: 'Site' });
      await waitFor(() => expect(toast).toHaveBeenCalledWith('Project renamed'));
    });

    it('is disabled offline with the message', async () => {
      const { user, mutate } = setup({ online: false });
      await user.clear(nameField());
      await user.type(nameField(), 'Site');
      await user.click(save());
      expect(save().getAttribute('aria-disabled')).toBe('true');
      expect(mutate).not.toHaveBeenCalled();
      expect(screen.getAllByText('Needs a connection').length).toBeGreaterThan(0);
    });
  });

  describe('making a project private', () => {
    const openPicker = async (user: ReturnType<typeof userEvent.setup>) => {
      await user.click(within(accessGroup()).getByRole('radio', { name: 'Private' }));
      return screen.findByRole('dialog', { name: 'Make Website private' });
    };

    it('asks who stays, starting with nobody picked, from the people of the team', async () => {
      const { user, mutate } = setup();
      const dialog = await openPicker(user);
      expect(
        within(dialog)
          .getAllByRole('checkbox')
          .map((box) => box.getAttribute('aria-label') ?? box.closest('label')?.textContent),
      ).toEqual(['Ben', 'Cal']);
      for (const box of within(dialog).getAllByRole('checkbox')) expect((box as HTMLInputElement).checked).toBe(false);
      expect(within(dialog).getByText('Nobody picked: only owners will see the project.')).toBeDefined();
      // The toggle did not change anything yet.
      expect(mutate).not.toHaveBeenCalled();
      // The page behind the dialog is inert: look at it by what it still holds.
      const publicRadio = document.querySelector<HTMLInputElement>('input[type="radio"][value="public"]');
      expect(publicRadio?.checked).toBe(true);
    });

    it('shows the numbers of the dry run for the very change it will push, then makes it private', async () => {
      const { user, mutate } = setup();
      const dialog = await openPicker(user);
      await user.click(within(dialog).getByRole('checkbox', { name: 'Cal' }));
      await user.click(within(dialog).getByRole('button', { name: 'Continue' }));
      expect(api).toHaveBeenCalledWith('post', '/api/projects/{projectId}/access-impact', {
        path: { projectId: WEBSITE },
        body: { access: 'private', member_ids: [CAL] },
        signal: expect.any(AbortSignal),
      });
      const confirm = await screen.findByRole('dialog', { name: 'Make Website private?' });
      await within(confirm).findByText('Ben will lose access to Website. 5 issues assigned to Ben will be unassigned.');
      expect(within(confirm).getByText('Pending invitations to Website will be revoked.')).toBeDefined();
      await user.click(within(confirm).getByRole('button', { name: 'Make private' }));
      expect(mutate).toHaveBeenCalledExactlyOnceWith('project.set_access', {
        project_id: WEBSITE,
        access: 'private',
        member_ids: [CAL],
      });
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(toast).toHaveBeenCalledWith('Website is now private.');
    });

    it('goes back to the list with Back and keeps what was picked', async () => {
      const { user } = setup();
      const dialog = await openPicker(user);
      await user.click(within(dialog).getByRole('checkbox', { name: 'Ben' }));
      await user.click(within(dialog).getByRole('button', { name: 'Continue' }));
      await screen.findByRole('dialog', { name: 'Make Website private?' });
      await user.click(screen.getByRole('button', { name: 'Back' }));
      const again = await screen.findByRole('dialog', { name: 'Make Website private' });
      expect(within(again).getByRole('checkbox', { name: 'Ben' })).toHaveProperty('checked', true);
    });

    it('does not make it private before the numbers are in, nor when they could not be loaded', async () => {
      vi.mocked(api).mockRejectedValue(new Error('boom'));
      const { user, mutate } = setup();
      const dialog = await openPicker(user);
      await user.click(within(dialog).getByRole('button', { name: 'Continue' }));
      const confirm = await screen.findByRole('dialog', { name: 'Make Website private?' });
      await within(confirm).findByText('Couldn’t check who will lose access.');
      await user.click(within(confirm).getByRole('button', { name: 'Make private' }));
      expect(mutate).not.toHaveBeenCalled();
    });

    it('stays open with a notice when the server refuses it', async () => {
      const { user } = setup({ answer: rejected('membership_invalid') });
      const dialog = await openPicker(user);
      await user.click(within(dialog).getByRole('button', { name: 'Continue' }));
      const confirm = await screen.findByRole('dialog', { name: 'Make Website private?' });
      await within(confirm).findByText(/will lose access/);
      await user.click(within(confirm).getByRole('button', { name: 'Make private' }));
      await waitFor(() =>
        expect(toast).toHaveBeenCalledWith(
          'Someone you picked is no longer in the team. Check the list and try again.',
        ),
      );
      expect(screen.getByRole('dialog', { name: 'Make Website private?' })).toBeDefined();
    });

    it('closes with a notice when the connection drops after Make private', async () => {
      const { user, tracker } = setup({ answer: new Promise(() => {}) as never });
      const dialog = await openPicker(user);
      await user.click(within(dialog).getByRole('button', { name: 'Continue' }));
      const confirm = await screen.findByRole('dialog', { name: 'Make Website private?' });
      await within(confirm).findByText(/will lose access/);
      await user.click(within(confirm).getByRole('button', { name: 'Make private' }));
      act(() => tracker.update({ online: false }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(toast).toHaveBeenCalledWith('The change will be applied when the connection is back.');
    });

    it('asks again after a reconnect and does not make it private on the old numbers meanwhile', async () => {
      const { user, mutate, tracker } = setup();
      const dialog = await openPicker(user);
      await user.click(within(dialog).getByRole('button', { name: 'Continue' }));
      const confirm = await screen.findByRole('dialog', { name: 'Make Website private?' });
      await within(confirm).findByText(/will lose access/);
      vi.mocked(api).mockReturnValue(new Promise(() => {}) as never);
      act(() => tracker.update({ online: false }));
      act(() => tracker.update({ online: true }));
      await waitFor(() => expect(api).toHaveBeenCalledTimes(2));
      const button = within(confirm).getByRole('button', { name: 'Make private' });
      expect(button.getAttribute('aria-disabled')).toBe('true');
      expect(within(confirm).getByText('Checking who will lose access…')).toBeDefined();
      await user.click(button);
      expect(mutate).not.toHaveBeenCalled();
    });

    it('says when nobody loses access', async () => {
      vi.mocked(api).mockResolvedValue({ lostAccessUserIds: [], unassignedIssues: 0 } as never);
      const { user } = setup();
      const dialog = await openPicker(user);
      await user.click(within(dialog).getByRole('button', { name: 'Continue' }));
      await screen.findByText('Nobody loses access to Website. Only the people you picked and the owners will see it.');
    });

    it('Esc closes it without changing anything', async () => {
      const { user, mutate } = setup();
      await openPicker(user);
      await user.keyboard('{Escape}');
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull(), { timeout: 3000 });
      expect(mutate).not.toHaveBeenCalled();
    });
  });

  describe('making a project public', () => {
    it('confirms that everyone in the team will see it, then sends project.set_access', async () => {
      const { user, mutate } = setup({ prefix: 'SEC' });
      await user.click(within(accessGroup()).getByRole('radio', { name: 'Public' }));
      const dialog = await screen.findByRole('dialog', { name: 'Make Security public?' });
      expect(dialog.textContent).toContain('Everyone in Web will see this project.');
      await user.click(within(dialog).getByRole('button', { name: 'Make public' }));
      expect(mutate).toHaveBeenCalledExactlyOnceWith('project.set_access', { project_id: SECURITY, access: 'public' });
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(toast).toHaveBeenCalledWith('Security is now public.');
    });

    it('does not change the access when Cancel is pressed', async () => {
      const { user, mutate } = setup({ prefix: 'SEC' });
      await user.click(within(accessGroup()).getByRole('radio', { name: 'Public' }));
      const dialog = await screen.findByRole('dialog', { name: 'Make Security public?' });
      await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(mutate).not.toHaveBeenCalled();
    });
  });

  describe('archiving', () => {
    const archiveButton = () => screen.getByRole('button', { name: 'Archive project' });

    beforeEach(() => push.mockClear());

    it('asks first, then sends project.archive, says so and goes to the team list', async () => {
      const { user, mutate } = setup();
      await user.click(archiveButton());
      const dialog = await screen.findByRole('alertdialog', { name: 'Archive Website?' });
      expect(dialog.textContent).toContain(
        'It’s hidden from navigation and becomes read-only. Issues keep their status. An owner or admin can unarchive it.',
      );
      expect(mutate).not.toHaveBeenCalled();
      await user.click(within(dialog).getByRole('button', { name: 'Archive project' }));
      expect(mutate).toHaveBeenCalledExactlyOnceWith('project.archive', { project_id: WEBSITE });
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
      expect(toast).toHaveBeenCalledWith('Website was archived.');
      expect(push).toHaveBeenCalledExactlyOnceWith(`/acme/team/${TEAM}`);
    });

    it('changes nothing when Cancel is pressed', async () => {
      const { user, mutate } = setup();
      await user.click(archiveButton());
      const dialog = await screen.findByRole('alertdialog', { name: 'Archive Website?' });
      await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
      expect(mutate).not.toHaveBeenCalled();
      expect(push).not.toHaveBeenCalled();
    });

    it('stays on the page with a notice when the server refuses', async () => {
      const { user } = setup({ answer: rejected('forbidden') });
      await user.click(archiveButton());
      const dialog = await screen.findByRole('alertdialog', { name: 'Archive Website?' });
      await user.click(within(dialog).getByRole('button', { name: 'Archive project' }));
      await waitFor(() => expect(toast).toHaveBeenCalledWith('Only owners and admins can change a project.'));
      expect(screen.getByRole('alertdialog', { name: 'Archive Website?' })).toBeTruthy();
      expect(push).not.toHaveBeenCalled();
    });

    it('is disabled offline with the message', async () => {
      const { user, mutate } = setup({ online: false });
      expect(archiveButton().getAttribute('aria-disabled')).toBe('true');
      await user.click(archiveButton());
      expect(screen.queryByRole('alertdialog')).toBeNull();
      expect(mutate).not.toHaveBeenCalled();
    });

    it('is not offered for the Triage project, which says why', () => {
      setup({ prefix: 'WEB' });
      expect(screen.queryByRole('button', { name: 'Archive project' })).toBeNull();
      expect(screen.getByText('The Triage project can’t be archived.')).toBeTruthy();
    });

    it('says an archived project is archived instead of offering it again', () => {
      setup({ prefix: 'OLD' }); // the sidebar fixture's archived project
      expect(screen.queryByRole('button', { name: 'Archive project' })).toBeNull();
      expect(screen.getByText(/This project is archived/)).toBeTruthy();
    });
  });

  describe('the access toggle offline', () => {
    it('is disabled with "Needs a connection" and opens nothing', async () => {
      const { user, mutate } = setup({ online: false });
      const radio = within(accessGroup()).getByRole('radio', { name: 'Private' });
      expect(radio.matches(':disabled')).toBe(true);
      await user.click(radio);
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(mutate).not.toHaveBeenCalled();
      expect(screen.getAllByText('Needs a connection').length).toBeGreaterThan(0);
    });
  });

  describe('members of a private project', () => {
    it('lists the people on the list who are current in the workspace, and says owners need no entry', () => {
      setup({ prefix: 'SEC' });
      // Ben and Dee are listed; Dee left the workspace.
      expect(
        within(members())
          .getAllByRole('listitem')
          .map((item) => item.textContent),
      ).toEqual([expect.stringContaining('Ben')]);
      expect(row('Ben').textContent).toContain('Member');
      expect(screen.getByText('Owners see every project without being listed.')).toBeDefined();
    });

    it('says so when no one is listed', () => {
      setup({
        prefix: 'OPS',
        store: (() => {
          const store = storeWithCalInTeam();
          act(() => store.batch((tx) => tx.deleteConfirmed('project_member', id('c13'))));
          return store;
        })(),
      });
      expect(screen.getByText('No one is listed. Only owners see this project.')).toBeDefined();
    });

    it('has no member list for a public project, and says how to take someone off it', () => {
      setup();
      expect(screen.queryByRole('list', { name: 'Project members' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Add member' })).toBeNull();
      expect(screen.getByText(/A public project has no member list/)).toBeDefined();
    });

    describe('adding', () => {
      const open = async (user: ReturnType<typeof userEvent.setup>) => {
        await user.click(screen.getByRole('button', { name: 'Add member' }));
        return screen.findByRole('listbox', { name: 'Add member' });
      };

      it('offers the people of the team who are not listed', async () => {
        const { user } = setup({ prefix: 'SEC' });
        const list = await open(user);
        // Ben is listed, Dee left the workspace.
        expect(
          within(list)
            .getAllByRole('option')
            .map((option) => option.textContent),
        ).toEqual([expect.stringContaining('Cal')]);
      });

      it('sends project_member.add for the picked person and confirms with a toast', async () => {
        const { user, mutate } = setup({ prefix: 'SEC' });
        const list = await open(user);
        await user.click(within(list).getByRole('option', { name: 'Cal' }));
        expect(mutate).toHaveBeenCalledExactlyOnceWith('project_member.add', { project_id: SECURITY, user_id: CAL });
        await waitFor(() => expect(toast).toHaveBeenCalledWith('Cal was added to Security.'));
      });

      it('does not offer the person again while the pull has not brought the row', async () => {
        const { user } = setup({ prefix: 'SEC' });
        const list = await open(user);
        await user.click(within(list).getByRole('option', { name: 'Cal' }));
        await waitFor(() => expect(toast).toHaveBeenCalledWith('Cal was added to Security.'));
        await user.click(screen.getByRole('button', { name: 'Add member' }));
        expect(screen.queryByRole('option', { name: /Cal/ })).toBeNull();
      });

      it('explains a refusal in a toast', async () => {
        const { user } = setup({ prefix: 'SEC', answer: rejected('membership_invalid') });
        const list = await open(user);
        await user.click(within(list).getByRole('option', { name: 'Cal' }));
        await waitFor(() =>
          expect(toast).toHaveBeenCalledWith('Cal is no longer in the team, or the project is public now.'),
        );
      });

      it('is disabled offline with "Needs a connection"', async () => {
        const { user, mutate } = setup({ prefix: 'SEC', online: false });
        const button = screen.getByRole('button', { name: 'Add member' });
        expect(button.getAttribute('aria-disabled')).toBe('true');
        await user.click(button);
        expect(screen.queryByRole('listbox')).toBeNull();
        expect(mutate).not.toHaveBeenCalled();
      });
    });

    describe('removing', () => {
      async function openDialog(user: ReturnType<typeof userEvent.setup>) {
        await user.click(within(row('Ben')).getByRole('button', { name: 'More for Ben' }));
        await user.click(await screen.findByRole('menuitem', { name: 'Remove Ben' }));
        return screen.findByRole('alertdialog', { name: 'Remove Ben from the project?' });
      }

      it('puts focus on the list heading once the last row is gone, not on the body', async () => {
        vi.mocked(api).mockResolvedValue({ unassignedIssues: 7 } as never);
        const { user, store } = setup({ prefix: 'SEC' });
        const dialog = await openDialog(user);
        await waitFor(() => expect(dialog.textContent).toContain('7 issues assigned to Ben'));
        await user.click(within(dialog).getByRole('button', { name: 'Remove Ben' }));
        await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
        const gone = sidebarRows.project_member.find((m) => m.user_id === BEN && m.project_id === SECURITY);
        act(() => store.batch((tx) => tx.deleteConfirmed('project_member', gone?.id as string)));
        await waitFor(() =>
          expect(document.activeElement).toBe(screen.getByRole('heading', { level: 2, name: 'Members' })),
        );
      });

      it('leaves focus on blank space when the person went there before someone else removed the row', async () => {
        const { user, store } = setup({ prefix: 'SEC' });
        within(row('Ben')).getByRole('button', { name: 'More for Ben' }).focus();
        await user.click(document.body);
        const gone = sidebarRows.project_member.find((m) => m.user_id === BEN && m.project_id === SECURITY);
        act(() => store.batch((tx) => tx.deleteConfirmed('project_member', gone?.id as string)));
        await act(() => new Promise((resolve) => setTimeout(resolve, 30)));
        expect(screen.queryByRole('button', { name: 'More for Ben' })).toBeNull();
        expect(document.activeElement).toBe(document.body);
      });

      it('says what the person loses, with the issues the server counts', async () => {
        // The local copy holds two of Ben's issues, the server counts seven: the server wins.
        vi.mocked(api).mockResolvedValue({ unassignedIssues: 7 } as never);
        const { user } = setup({ prefix: 'SEC' });
        const dialog = await openDialog(user);
        await waitFor(() =>
          expect(dialog.textContent).toContain(
            'Ben will lose access to Security. 7 issues assigned to Ben will be unassigned.',
          ),
        );
        expect(api).toHaveBeenCalledExactlyOnceWith(
          'get',
          '/api/projects/{projectId}/members/{userId}/removal-impact',
          { path: { projectId: SECURITY, userId: BEN }, signal: expect.any(AbortSignal) },
        );
      });

      it('waits for the server before Remove can be used', async () => {
        vi.mocked(api).mockReturnValue(new Promise(() => {}) as never);
        const { user, mutate } = setup({ prefix: 'SEC' });
        const dialog = await openDialog(user);
        expect(dialog.textContent).toContain('Checking what Ben will lose…');
        const confirm = within(dialog).getByRole('button', { name: 'Remove Ben' });
        expect(confirm.getAttribute('aria-disabled')).toBe('true');
        await user.click(confirm);
        expect(mutate).not.toHaveBeenCalled();
      });

      it('says it could not check, offers Try again, and does not remove meanwhile', async () => {
        vi.mocked(api).mockRejectedValueOnce(new Error('boom'));
        vi.mocked(api).mockResolvedValueOnce({ unassignedIssues: 1 } as never);
        const { user, mutate } = setup({ prefix: 'SEC' });
        const dialog = await openDialog(user);
        await within(dialog).findByText(/Couldn’t check what Ben will lose\./);
        await user.click(within(dialog).getByRole('button', { name: 'Remove Ben' }));
        expect(mutate).not.toHaveBeenCalled();
        await user.click(within(dialog).getByRole('button', { name: 'Try again' }));
        await waitFor(() => expect(dialog.textContent).toContain('1 issue assigned to Ben will be unassigned.'));
      });

      it('falls back to the local count when the connection drops before the server has answered', async () => {
        vi.mocked(api).mockReturnValue(new Promise(() => {}) as never);
        const { user, tracker } = setup({ prefix: 'SEC' });
        const dialog = await openDialog(user);
        act(() => tracker.update({ online: false }));
        await waitFor(() =>
          expect(dialog.textContent).toContain(
            'Ben will lose access to Security. 2 issues assigned to Ben will be unassigned.',
          ),
        );
        expect(within(dialog).getByRole('button', { name: 'Remove Ben' }).getAttribute('aria-disabled')).toBe('true');
      });

      it('starts on Cancel, then removes with project_member.remove', async () => {
        vi.mocked(api).mockResolvedValue({ unassignedIssues: 2 } as never);
        const { user, mutate } = setup({ prefix: 'SEC' });
        const dialog = await openDialog(user);
        await waitFor(() => expect(dialog.textContent).toContain('2 issues'));
        await waitFor(() =>
          expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Cancel' })),
        );
        await user.click(within(dialog).getByRole('button', { name: 'Remove Ben' }));
        expect(mutate).toHaveBeenCalledExactlyOnceWith('project_member.remove', { project_id: SECURITY, user_id: BEN });
        await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
        expect(toast).toHaveBeenCalledWith('Ben was removed from Security.');
      });

      it('stays open with a notice when the server refuses it', async () => {
        vi.mocked(api).mockResolvedValue({ unassignedIssues: 2 } as never);
        const { user } = setup({ prefix: 'SEC', answer: rejected('not_found') });
        const dialog = await openDialog(user);
        await waitFor(() => expect(dialog.textContent).toContain('2 issues'));
        await user.click(within(dialog).getByRole('button', { name: 'Remove Ben' }));
        await waitFor(() =>
          expect(toast).toHaveBeenCalledWith('This project no longer exists, or you can no longer see it.'),
        );
        expect(screen.getByRole('alertdialog')).toBeDefined();
      });

      it('closes with a notice when the connection drops after Confirm', async () => {
        vi.mocked(api).mockResolvedValue({ unassignedIssues: 2 } as never);
        const { user, tracker } = setup({ prefix: 'SEC', answer: new Promise(() => {}) as never });
        const dialog = await openDialog(user);
        await waitFor(() => expect(dialog.textContent).toContain('2 issues'));
        await user.click(within(dialog).getByRole('button', { name: 'Remove Ben' }));
        act(() => tracker.update({ online: false }));
        await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
        expect(toast).toHaveBeenCalledWith('The removal will be applied when the connection is back.');
      });

      it('says an owner keeps access when removed from the list', async () => {
        const store = storeWithCalInTeam();
        act(() =>
          store.batch((tx) =>
            tx.putConfirmed('project_member', { ...rows.projectMember(id('c14'), SECURITY), user_id: ANA }),
          ),
        );
        const { user } = setup({ prefix: 'SEC', store });
        await user.click(within(row('Ana')).getByRole('button', { name: 'More for Ana' }));
        await user.click(await screen.findByRole('menuitem', { name: 'Remove Ana' }));
        const dialog = await screen.findByRole('alertdialog', { name: 'Remove Ana from the project?' });
        expect(dialog.textContent).toContain('Ana is an owner and keeps access to Security.');
        // Nothing of an owner is unassigned: there is nothing to ask, and Remove is not held up.
        expect(api).not.toHaveBeenCalled();
        expect(within(dialog).getByRole('button', { name: 'Remove Ana' }).getAttribute('aria-disabled')).toBeNull();
      });

      it('is disabled offline with "Needs a connection"', async () => {
        const { user } = setup({ prefix: 'SEC', online: false });
        await user.click(within(row('Ben')).getByRole('button', { name: 'More for Ben' }));
        const item = await screen.findByRole('menuitem', { name: 'Remove Ben' });
        expect(item.getAttribute('aria-disabled')).toBe('true');
        expect(item.getAttribute('aria-description')).toBe('Needs a connection');
        await user.click(item);
        expect(screen.queryByRole('alertdialog')).toBeNull();
      });
    });
  });
});
