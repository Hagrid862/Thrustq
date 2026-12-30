// @vitest-environment jsdom

import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../lib/api/client';
import { id } from '../lib/local-db/testing';
import { StoreProvider } from '../lib/store/hooks';
import { ANA, BEN, CAL, sidebarRows, sidebarStore } from '../lib/store/sidebar-fixture';
import type { Store } from '../lib/store/store';
import type { MutationOutcome, SyncEngine } from '../lib/sync';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import type { SyncStatus } from '../lib/sync/status';
import { description } from '../lib/testing/description';
import { setViewportWidth } from '../lib/testing/viewport';
import { toast } from '../lib/toast';
import { AppShell } from './app-shell';
import { MembersPage } from './members-page';

vi.mock('next/navigation', () => ({
  usePathname: () => '/acme/settings/members',
  useParams: () => ({ workspace: 'acme' }),
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock('../lib/api/client', () => ({ api: vi.fn() }));
vi.mock('../lib/toast', () => ({ toast: vi.fn() }));
vi.mock('../lib/report-error', () => ({ safeReportError: vi.fn() }));

const WORKSPACE = sidebarRows.workspace[0]?.id as string;
const IMPACT = { lostProjects: 4, lostPrivateProjects: 3, unassignedIssues: 12 };

/** What `GET /api/invitations` answers: the page asks for it beside the removal impact. */
let pendingRows: unknown[] = [];

const IDLE: SyncStatus = { state: 'idle', pending: 0, stopped: null, hasCopy: true };

type Fake = { engine: SyncEngine; mutate: ReturnType<typeof vi.fn>; setStatus: (status: SyncStatus) => void };

/** An engine that answers every mutation with `outcome`. Only what the page reads: `mutate` and the status. */
function fakeEngine(
  outcome: MutationOutcome | Promise<MutationOutcome> = { status: 'applied', result: {} },
  first = IDLE,
): Fake {
  let status = first;
  const listeners = new Set<() => void>();
  const mutate = vi.fn(async () => ({ mutationId: id('f1'), settled: Promise.resolve(outcome) }));
  const engine = {
    mutate,
    subscribeStatus: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getStatus: () => status,
  } as unknown as SyncEngine;
  const setStatus = (next: SyncStatus) => {
    status = next;
    for (const listener of listeners) listener();
  };
  return { engine, mutate, setStatus };
}

function Providers({
  store,
  userId,
  engine,
  children,
}: {
  store: Store;
  userId: string;
  engine: SyncEngine | null;
  children: ReactNode;
}) {
  return (
    <StoreProvider store={store}>
      <SyncIdentityProvider value={{ userId, workspaceId: WORKSPACE }}>
        <SyncEngineProvider value={engine}>
          <AppShell sidebar={null} sidebarMode="expanded" sidebarWidth={null}>
            {children}
          </AppShell>
        </SyncEngineProvider>
      </SyncIdentityProvider>
    </StoreProvider>
  );
}

function renderPage({
  userId = ANA,
  store = sidebarStore(),
  fake = fakeEngine(),
}: {
  userId?: string;
  store?: Store;
  fake?: Fake;
} = {}) {
  const user = userEvent.setup();
  render(
    <Providers store={store} userId={userId} engine={fake.engine}>
      <MembersPage />
    </Providers>,
  );
  return { user, store, ...fake };
}

/** The calls for the removal impact: the page also asks for the pending invitations. */
const impactCalls = () => vi.mocked(api).mock.calls.filter(([, path]) => String(path).includes('removal-impact'));

const row = (name: string) =>
  within(screen.getByRole('list', { name: 'Members' }))
    .getByText(name)
    .closest('li') as HTMLElement;

/** A store where Ben is an owner too. */
function twoOwners(): Store {
  const store = sidebarStore();
  store.batch((tx) => {
    tx.replaceConfirmed({
      ...sidebarRows,
      workspace_member: sidebarRows.workspace_member.map((m) =>
        m.user_id === BEN ? { ...m, role: 'owner' as const } : m,
      ),
    });
  });
  return store;
}

describe('MembersPage', () => {
  beforeEach(() => {
    setViewportWidth(1440);
    pendingRows = [];
    vi.mocked(api).mockImplementation((async (_method: string, path: string) =>
      path === '/api/invitations' ? { invitations: pendingRows } : IMPACT) as never);
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  describe('the list', () => {
    it('is the Members page with the current members by name, their emails and roles, read from the local copy', () => {
      renderPage();
      expect(screen.getByRole('heading', { level: 1, name: 'Members' })).toBeTruthy();
      const list = screen.getByRole('list', { name: 'Members' });
      expect(
        within(list)
          .getAllByRole('listitem')
          .map((item) => item.textContent),
      ).toEqual([expect.stringContaining('Ana'), expect.stringContaining('Ben'), expect.stringContaining('Cal')]);
      expect(within(row('Ana')).getByRole('button', { name: /Owner, change role of Ana/ })).toBeTruthy();
      expect(within(row('Ben')).getByRole('button', { name: /Member, change role of Ben/ })).toBeTruthy();
      expect(row('Ben').textContent).toContain('ben@example.com');
    });

    it('marks the viewer and leaves out former members', () => {
      renderPage();
      expect(row('Ana').textContent).toContain('(you)');
      expect(screen.queryByText('Dee')).toBeNull();
    });

    it('shows a person without a name by their email', () => {
      const store = sidebarStore();
      store.batch((tx) =>
        tx.replaceConfirmed({
          ...sidebarRows,
          user: sidebarRows.user.map((u) => (u.id === CAL ? { ...u, name: null } : u)),
        }),
      );
      renderPage({ store });
      expect(within(screen.getByRole('list', { name: 'Members' })).getByText('cal@example.com')).toBeTruthy();
    });

    it('waits behind the skeleton while the local copy loads', () => {
      const store = sidebarStore();
      store.batch((tx) => tx.setStatus('loading'));
      renderPage({ store });
      expect(screen.queryByRole('list', { name: 'Members' })).toBeNull();
      expect(document.querySelector('[aria-busy="true"]')).toBeTruthy();
    });

    it('keeps the columns for the role and "⋯" on a row an admin can’t change, so the addresses line up', () => {
      const store = sidebarStore();
      store.batch((tx) =>
        tx.replaceConfirmed({
          ...sidebarRows,
          workspace_member: sidebarRows.workspace_member.map((m) =>
            m.user_id === BEN ? { ...m, role: 'admin' as const } : m,
          ),
        }),
      );
      renderPage({ userId: BEN, store });
      expect(within(row('Ana')).queryAllByRole('button')).toHaveLength(0);
      expect(row('Ana').children).toHaveLength(row('Cal').children.length);
    });

    it('is read-only for a member: roles as text, no buttons, no menus', () => {
      renderPage({ userId: BEN });
      expect(row('Ana').textContent).toContain('Owner');
      expect(row('Ben').textContent).toContain('(you)');
      expect(within(screen.getByRole('list', { name: 'Members' })).queryAllByRole('button')).toHaveLength(0);
    });
  });

  describe('search (#700)', () => {
    const names = () =>
      within(screen.getByRole('list', { name: 'Members' }))
        .queryAllByRole('listitem')
        .map((item) => item.getAttribute('data-row'));

    it('narrows the list by name or email while typing, and Escape brings everyone back', async () => {
      const { user } = renderPage();
      const search = screen.getByRole('searchbox', { name: 'Search members' });
      await user.type(search, 'BEN@');
      expect(names()).toEqual([BEN]);
      expect(screen.getByRole('status').textContent).toBe('1 member found');
      await user.clear(search);
      await user.type(search, 'zzz');
      expect(names()).toEqual([]);
      expect(screen.getByText('No members match “zzz”.')).toBeTruthy();
      await user.keyboard('{Escape}');
      expect(names()).toEqual([ANA, BEN, CAL]);
    });
  });

  describe('pending invitations', () => {
    const invitation = (email: string | null, extra: object = {}) => ({
      id: id(email ?? 'link'),
      kind: email ? 'email' : 'link',
      email,
      teamId: null,
      projectId: null,
      invitedById: ANA,
      expiresAt: '2099-12-19T12:00:00.000Z',
      createdAt: '2026-12-12T12:00:00.000Z',
      ...extra,
    });

    it('lists them under the members for an owner, with Resend and Revoke', async () => {
      pendingRows = [invitation('dan@example.test'), invitation(null)];
      renderPage();
      const list = await screen.findByRole('list', { name: 'Pending invitations' });
      expect(within(list).getAllByRole('listitem')).toHaveLength(2);
      expect(within(list).getByRole('button', { name: 'Resend the invitation to dan@example.test' })).toBeTruthy();
      expect(within(list).getByRole('button', { name: 'More for Invitation link' })).toBeTruthy();
      // They are not members: the list of members stays as it was.
      expect(within(screen.getByRole('list', { name: 'Members' })).getAllByRole('listitem')).toHaveLength(3);
    });

    it('is left out when there are none', async () => {
      renderPage();
      await waitFor(() => expect(api).toHaveBeenCalledWith('get', '/api/invitations', expect.anything()));
      expect(screen.queryByRole('list', { name: 'Pending invitations' })).toBeNull();
    });

    it('is not shown to a member, and not asked for', () => {
      pendingRows = [invitation('dan@example.test')];
      renderPage({ userId: BEN });
      expect(screen.queryByRole('list', { name: 'Pending invitations' })).toBeNull();
      expect(api).not.toHaveBeenCalledWith('get', '/api/invitations', expect.anything());
    });
  });

  describe('changing a role', () => {
    it('is a menu on the role button; picking a role sends workspace_member.set_role and shows it at once', async () => {
      const { user, mutate } = renderPage();
      await user.click(within(row('Ben')).getByRole('button', { name: /change role of Ben/ }));
      await user.click(await screen.findByRole('menuitem', { name: 'Owner' }));
      expect(mutate).toHaveBeenCalledWith('workspace_member.set_role', { user_id: BEN, role: 'owner' });
      await waitFor(() => expect(within(row('Ben')).getByRole('button', { name: /^Owner, change role/ })).toBeTruthy());
    });

    it('works from the keyboard: Enter opens the menu, the arrows move, Enter picks', async () => {
      const { user, mutate } = renderPage();
      await user.tab();
      const button = within(row('Ben')).getByRole('button', { name: /change role of Ben/ });
      button.focus();
      await user.keyboard('{Enter}');
      await screen.findByRole('menu', { name: 'Role of Ben' });
      // Opened with the keyboard, the first row that can be picked is active, a moment after the menu appears.
      await waitFor(() => expect(document.activeElement?.textContent).toBe('Owner'));
      await user.keyboard('{ArrowDown}');
      expect(document.activeElement?.textContent).toBe('Admin');
      // "Member" is Ben's own role and disabled: a stop that says why.
      await user.keyboard('{ArrowDown}');
      expect(document.activeElement?.textContent).toBe('MemberBen is already a member');
      await user.keyboard('{ArrowDown}');
      expect(document.activeElement?.textContent).toBe('Guest');
      await user.keyboard('{Enter}');
      expect(mutate).toHaveBeenCalledWith('workspace_member.set_role', { user_id: BEN, role: 'guest' });
    });

    it('is also in the "⋯" menu as Change role, a submenu opened with the arrow key', async () => {
      const { user, mutate } = renderPage();
      const more = within(row('Ben')).getByRole('button', { name: 'More for Ben' });
      more.focus();
      await user.keyboard('{Enter}');
      // Opened with the keyboard, the first row is active.
      await waitFor(() => expect(document.activeElement?.textContent).toBe('Change role'));
      await user.keyboard('{ArrowRight}');
      await screen.findByRole('menu', { name: 'Change role' });
      // The submenu opens on its first row, "Owner" (Ben's own role, "Member", comes second and is disabled).
      await waitFor(() => expect(document.activeElement?.textContent).toBe('Owner'));
      await user.keyboard('{Enter}');
      expect(mutate).toHaveBeenCalledWith('workspace_member.set_role', { user_id: BEN, role: 'owner' });
    });

    it('explains a refusal in a toast and puts the old role back', async () => {
      const { user } = renderPage({
        fake: fakeEngine({ status: 'rejected', code: 'membership_invalid', message: 'gone' } as MutationOutcome),
      });
      await user.click(within(row('Ben')).getByRole('button', { name: /change role of Ben/ }));
      await user.click(await screen.findByRole('menuitem', { name: 'Owner' }));
      await waitFor(() => expect(toast).toHaveBeenCalledWith('Ben is no longer in the workspace.'));
      expect(within(row('Ben')).getByRole('button', { name: /^Member, change role/ })).toBeTruthy();
    });
  });

  describe('the last owner', () => {
    it('can neither be made a member nor removed, and the menu says why', async () => {
      const { user, mutate } = renderPage();
      await user.click(within(row('Ana')).getByRole('button', { name: /change role of Ana/ }));
      const member = await screen.findByRole('menuitem', { name: 'Member' });
      expect(member.getAttribute('aria-disabled')).toBe('true');
      expect(description(member)).toBe('A workspace needs at least one owner');
      // Also written in the menu, for whoever doesn't hover the greyed row.
      expect(within(screen.getByRole('menu')).getByText('A workspace needs at least one owner')).toBeTruthy();
      await user.keyboard('{Escape}');

      await user.click(within(row('Ana')).getByRole('button', { name: 'More for Ana' }));
      const remove = await screen.findByRole('menuitem', { name: 'Remove Ana' });
      expect(remove.getAttribute('aria-disabled')).toBe('true');
      expect(description(remove)).toBe('A workspace needs at least one owner');
      await user.click(remove);
      expect(screen.queryByRole('alertdialog')).toBeNull();
      expect(mutate).not.toHaveBeenCalled();
    });

    it('is read from the synced rows: with a second owner the first can be demoted', async () => {
      const { user } = renderPage({ store: twoOwners() });
      await user.click(within(row('Ana')).getByRole('button', { name: /change role of Ana/ }));
      const member = await screen.findByRole('menuitem', { name: 'Member' });
      expect(member.getAttribute('aria-disabled')).toBeNull();
    });
  });

  describe('removing someone', () => {
    async function openDialog(user: ReturnType<typeof userEvent.setup>, name = 'Ben') {
      await user.click(within(row(name)).getByRole('button', { name: `More for ${name}` }));
      await user.click(await screen.findByRole('menuitem', { name: `Remove ${name}` }));
      return screen.findByRole('alertdialog', { name: `Remove ${name}?` });
    }

    it('asks what the person would lose and shows it in the dialog', async () => {
      const { user } = renderPage();
      const dialog = await openDialog(user);
      expect(api).toHaveBeenCalledWith('get', '/api/workspaces/{workspaceId}/members/{userId}/removal-impact', {
        path: { workspaceId: WORKSPACE, userId: BEN },
        signal: expect.any(AbortSignal),
      });
      await within(dialog).findByText(
        'Ben will lose access to 3 private projects. 12 issues assigned to Ben will be unassigned.',
      );
    });

    it('starts on Cancel, waits for the numbers, then removes with workspace_member.remove', async () => {
      const { user, mutate } = renderPage();
      const dialog = await openDialog(user);
      await waitFor(() => expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Cancel' })));
      await within(dialog).findByText(/will lose access to 3 private projects/);
      await user.click(within(dialog).getByRole('button', { name: 'Remove Ben' }));
      expect(mutate).toHaveBeenCalledWith('workspace_member.remove', { user_id: BEN });
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
      expect(toast).toHaveBeenCalledWith('Ben was removed.');
    });

    const without = (store: Store, userId: string) =>
      store.batch((tx) => {
        tx.replaceConfirmed({
          ...sidebarRows,
          workspace_member: sidebarRows.workspace_member.filter((m) => m.user_id !== userId),
        });
      });

    it('puts focus on the next row once the row is gone, not on the body', async () => {
      const { user, store } = renderPage();
      const dialog = await openDialog(user);
      await within(dialog).findByText(/will lose access to 3 private projects/);
      await user.click(within(dialog).getByRole('button', { name: 'Remove Ben' }));
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
      act(() => without(store, BEN));
      await waitFor(() =>
        expect(document.activeElement).toBe(within(row('Cal')).getByRole('button', { name: /change role of Cal/ })),
      );
    });

    it('does the same when the row goes while the dialog is still up', async () => {
      const store = sidebarStore();
      const fake = fakeEngine();
      fake.mutate.mockImplementation(async () => {
        act(() => without(store, BEN));
        return { mutationId: id('f1'), settled: Promise.resolve({ status: 'applied', result: {} }) };
      });
      const { user } = renderPage({ store, fake });
      const dialog = await openDialog(user);
      await within(dialog).findByText(/will lose access to 3 private projects/);
      await user.click(within(dialog).getByRole('button', { name: 'Remove Ben' }));
      await waitFor(() =>
        expect(document.activeElement).toBe(within(row('Cal')).getByRole('button', { name: /change role of Cal/ })),
      );
    });

    it('leaves focus on blank space when the person went there before someone else removed the row', async () => {
      const { user, store } = renderPage();
      within(row('Ben')).getByRole('button', { name: 'More for Ben' }).focus();
      await user.click(document.body);
      act(() => without(store, BEN));
      await act(() => new Promise((resolve) => setTimeout(resolve, 30)));
      expect(document.activeElement).toBe(document.body);
    });

    it('does not remove before the impact is known', async () => {
      vi.mocked(api).mockReturnValue(new Promise(() => {}) as never);
      const { user, mutate } = renderPage();
      const dialog = await openDialog(user);
      const confirm = within(dialog).getByRole('button', { name: 'Remove Ben' });
      expect(confirm.getAttribute('aria-disabled')).toBe('true');
      await user.click(confirm);
      expect(mutate).not.toHaveBeenCalled();
    });

    it('says so, and cannot remove, when the impact could not be loaded', async () => {
      vi.mocked(api).mockRejectedValue(new Error('boom'));
      const { user, mutate } = renderPage();
      const dialog = await openDialog(user);
      await within(dialog).findByText('Couldn’t check what Ben will lose.');
      const confirm = within(dialog).getByRole('button', { name: 'Remove Ben' });
      await user.click(confirm);
      expect(mutate).not.toHaveBeenCalled();
    });

    it('is online-only: offline the confirm button is unavailable with "Needs a connection"', async () => {
      const { user, mutate } = renderPage({ fake: fakeEngine(undefined, { ...IDLE, state: 'offline' }) });
      const dialog = await openDialog(user);
      expect(within(dialog).getByText('Needs a connection')).toBeTruthy();
      const confirm = within(dialog).getByRole('button', { name: 'Remove Ben' });
      expect(confirm.getAttribute('aria-disabled')).toBe('true');
      await user.click(confirm);
      expect(mutate).not.toHaveBeenCalled();
      expect(api).not.toHaveBeenCalled();
    });

    it('is unavailable on a sync error too, as the indicator shows it as offline', async () => {
      const { user, mutate } = renderPage({ fake: fakeEngine(undefined, { ...IDLE, state: 'error' }) });
      const dialog = await openDialog(user);
      expect(within(dialog).getByText('Needs a connection')).toBeTruthy();
      const confirm = within(dialog).getByRole('button', { name: 'Remove Ben' });
      expect(confirm.getAttribute('aria-disabled')).toBe('true');
      await user.click(confirm);
      expect(mutate).not.toHaveBeenCalled();
    });

    it('closes with a notice, focus back on "⋯", when the connection drops after Confirm', async () => {
      const fake = fakeEngine(new Promise(() => {}) as never);
      const { user, mutate } = renderPage({ fake });
      const dialog = await openDialog(user);
      await within(dialog).findByText(/will lose access/);
      await user.click(within(dialog).getByRole('button', { name: 'Remove Ben' }));
      expect(mutate).toHaveBeenCalledWith('workspace_member.remove', { user_id: BEN });
      expect(screen.getByRole('alertdialog')).toBeTruthy();
      act(() => fake.setStatus({ ...IDLE, state: 'offline' }));
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
      expect(toast).toHaveBeenCalledWith('Ben will be removed when the connection is back.');
      await waitFor(() =>
        expect(document.activeElement).toBe(within(row('Ben')).getByRole('button', { name: 'More for Ben' })),
      );
    });

    it('closes with another notice when sync stops after Confirm, which never answers', async () => {
      const fake = fakeEngine(new Promise(() => {}) as never);
      const { user } = renderPage({ fake });
      const dialog = await openDialog(user);
      await within(dialog).findByText(/will lose access/);
      await user.click(within(dialog).getByRole('button', { name: 'Remove Ben' }));
      act(() => fake.setStatus({ ...IDLE, stopped: 'client_error' }));
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
      expect(toast).toHaveBeenCalledWith('Sync stopped. The removal of Ben was not sent.');
    });

    it('asks the impact again when the connection comes back', async () => {
      const fake = fakeEngine(undefined, { ...IDLE, state: 'offline' });
      const { user } = renderPage({ fake });
      const dialog = await openDialog(user);
      expect(impactCalls()).toHaveLength(0);
      act(() => fake.setStatus(IDLE));
      await within(dialog).findByText(/will lose access to 3 private projects/);
      expect(impactCalls()).toHaveLength(1);
    });

    it('offers Try again when the impact could not be loaded', async () => {
      let failures = 1;
      vi.mocked(api).mockImplementation((async (_method: string, path: string) => {
        if (path === '/api/invitations') return { invitations: [] };
        if (failures-- > 0) throw new Error('boom');
        return IMPACT;
      }) as never);
      const { user } = renderPage();
      const dialog = await openDialog(user);
      await user.click(await within(dialog).findByRole('button', { name: 'Try again' }));
      await within(dialog).findByText(/will lose access to 3 private projects/);
      expect(impactCalls()).toHaveLength(2);
    });

    it('stays open with a notice when the server refuses it', async () => {
      const { user } = renderPage({
        fake: fakeEngine({ status: 'rejected', code: 'last_owner', message: 'x' } as MutationOutcome),
      });
      const dialog = await openDialog(user);
      await within(dialog).findByText(/will lose access/);
      await user.click(within(dialog).getByRole('button', { name: 'Remove Ben' }));
      await waitFor(() => expect(toast).toHaveBeenCalledWith('A workspace needs at least one owner.'));
      expect(screen.getByRole('alertdialog')).toBeTruthy();
    });

    it('works from the keyboard: the menu, the dialog and Esc, which returns focus to "⋯"', async () => {
      const { user, mutate } = renderPage();
      const more = within(row('Ben')).getByRole('button', { name: 'More for Ben' });
      more.focus();
      await user.keyboard('{Enter}');
      // Change role is first and takes the focus a moment after the menu appears; Remove Ben is behind the divider.
      await waitFor(() => expect(document.activeElement?.textContent).toBe('Change role'));
      await user.keyboard('{ArrowDown}');
      expect(document.activeElement?.textContent).toBe('Remove Ben');
      await user.keyboard('{Enter}');
      const dialog = await screen.findByRole('alertdialog', { name: 'Remove Ben?' });
      // Focus is in the dialog (on Cancel) before the key goes to it.
      await waitFor(() => expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Cancel' })));
      await user.keyboard('{Escape}');
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull(), { timeout: 3000 });
      await waitFor(() => expect(document.activeElement).toBe(more));
      expect(mutate).not.toHaveBeenCalled();
    });

    it('cannot remove yourself', async () => {
      const { user } = renderPage({ store: twoOwners() });
      await user.click(within(row('Ana')).getByRole('button', { name: 'More for Ana' }));
      const remove = await screen.findByRole('menuitem', { name: 'Remove Ana' });
      expect(remove.getAttribute('aria-disabled')).toBe('true');
      expect(description(remove)).toBe('Another owner can remove you');
    });
  });

  describe('offline', () => {
    it('keeps the list and disables the role change with the reason', async () => {
      const { user, mutate } = renderPage({ fake: fakeEngine(undefined, { ...IDLE, state: 'offline' }) });
      expect(row('Ben')).toBeTruthy();
      await user.click(within(row('Ben')).getByRole('button', { name: /change role of Ben/ }));
      const owner = await screen.findByRole('menuitem', { name: 'Owner' });
      expect(owner.getAttribute('aria-disabled')).toBe('true');
      expect(description(owner)).toBe('Needs a connection');
      await user.click(owner);
      expect(mutate).not.toHaveBeenCalled();
    });

    it('disables changes while sync is not running yet, the copy is read-only', async () => {
      const store = sidebarStore();
      const user = userEvent.setup();
      render(
        <Providers store={store} userId={ANA} engine={null}>
          <MembersPage />
        </Providers>,
      );
      await user.click(within(row('Ben')).getByRole('button', { name: /change role of Ben/ }));
      const owner = await screen.findByRole('menuitem', { name: 'Owner' });
      expect(owner.getAttribute('aria-disabled')).toBe('true');
    });
  });

  it('lets a pending role change wait for the pull without flicker', async () => {
    const { user } = renderPage();
    await user.click(within(row('Ben')).getByRole('button', { name: /change role of Ben/ }));
    await user.click(await screen.findByRole('menuitem', { name: 'Owner' }));
    await act(async () => {});
    expect(within(row('Ben')).getByRole('button', { name: /^Owner, change role/ })).toBeTruthy();
  });
});

describe('MembersPage for an admin (#715)', () => {
  afterEach(cleanup);
  beforeEach(() => {
    setViewportWidth(1440);
    vi.mocked(api).mockResolvedValue({ invitations: [] } as never);
  });

  const asAdmin = () =>
    sidebarStore({
      workspace_member: sidebarRows.workspace_member.map((row) =>
        row.user_id === BEN ? { ...row, role: 'admin' as const } : row,
      ),
    });

  it('manages members but not owners, and can’t make one', async () => {
    const { user } = renderPage({ userId: BEN, store: asAdmin() });
    expect(within(row('Ana')).queryByRole('button')).toBeNull();
    await user.click(within(row('Cal')).getByRole('button', { name: /change role of Cal/ }));
    const menu = await screen.findByRole('menu', { name: 'Role of Cal' });
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toEqual(['Admin', 'MemberCal is already a member', 'Guest']);
  });
});
