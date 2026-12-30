// @vitest-environment jsdom
import { Sidebar as LurtSidebar } from '@lurtia/lurt';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { id, rows } from '../lib/local-db/testing';
import { StoreProvider } from '../lib/store/hooks';
import { ANA, BEN, sidebarRows, sidebarStore } from '../lib/store/sidebar-fixture';
import { Store } from '../lib/store/store';
import type { MutationOutcome, SyncEngine } from '../lib/sync/engine';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import { SyncStatusTracker } from '../lib/sync/status';
import { setViewportWidth } from '../lib/testing/viewport';
import { Sidebar } from './sidebar';
import { SidebarLandmark } from './sidebar-landmark';
import { DeletionNotice } from './workspace-deletion';
import { EXPORT_COOLDOWN_MS, WorkspaceSettings } from './workspace-settings';

const page = vi.hoisted(() => ({ pathname: '/acme/settings' }));
vi.mock('next/navigation', () => ({
  usePathname: () => page.pathname,
  useParams: () => ({ workspace: 'acme' }),
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock('./use-sign-out', () => ({ useSignOut: () => ({ start: vi.fn(), dialog: null }) }));
vi.mock('../lib/toast', () => ({ toast: vi.fn() }));
const { toast } = await import('../lib/toast');

const WORKSPACE = sidebarRows.workspace[0]?.id as string;
const applied: MutationOutcome = { status: 'applied', result: {} };
const rejected = (code: string) => ({ status: 'rejected', code, message: code }) as unknown as MutationOutcome;

type Setup = {
  userId?: string;
  store?: Store;
  online?: boolean;
  hasCopy?: boolean;
  /** The server's answer to a mutation, or a promise that settles it later. */
  answer?: MutationOutcome | Promise<MutationOutcome>;
  withEngine?: boolean;
  withIdentity?: boolean;
  /** Stands in for the download of the export. */
  exportData?: (workspaceId: string) => void;
};

function setup({
  userId = ANA,
  store = sidebarStore(),
  online = true,
  hasCopy = true,
  answer = applied,
  withEngine = true,
  withIdentity = true,
  exportData = vi.fn(),
}: Setup = {}) {
  const tracker = new SyncStatusTracker({ online, hasCopy, catchingUp: false });
  const mutate = vi.fn(async () => ({ mutationId: 'm1', settled: Promise.resolve(answer) }));
  const pull = vi.fn(async () => {});
  const engine = withEngine
    ? ({
        mutate,
        pull,
        getStatus: () => tracker.get(),
        subscribeStatus: (listener: () => void) => tracker.subscribe(listener),
      } as unknown as SyncEngine)
    : null;
  const wrap = (children: ReactNode) => (
    <StoreProvider store={store}>
      <SyncIdentityProvider value={withIdentity ? { userId, workspaceId: WORKSPACE } : null}>
        <SyncEngineProvider value={engine}>{children}</SyncEngineProvider>
      </SyncIdentityProvider>
    </StoreProvider>
  );
  const user = userEvent.setup();
  const view = render(wrap(<WorkspaceSettings exportData={exportData} />));
  return { user, store, mutate, pull, tracker, view, wrap, exportData };
}

const nameField = () => screen.getByRole('textbox', { name: 'Workspace name' }) as HTMLInputElement;
const save = () => screen.getByRole('button', { name: /^Sav/ });
const exportButton = () => screen.getByRole('button', { name: 'Export data' });

describe('WorkspaceSettings', () => {
  beforeEach(() => setViewportWidth(1440));
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  describe('who sees it', () => {
    it('shows an owner the name field with the current name, under the page title', () => {
      setup({ userId: ANA });
      expect(screen.getByRole('heading', { level: 1, name: 'Settings' })).toBeDefined();
      expect(nameField().value).toBe('Acme');
    });

    it('has only "Leave workspace" for a member', () => {
      setup({ userId: BEN });
      const main = within(screen.getByRole('main'));
      expect(main.getAllByRole('region').map((region) => region.getAttribute('aria-labelledby'))).toHaveLength(1);
      expect(main.getByRole('region', { name: 'Leave workspace' })).toBeDefined();
      expect(main.queryByRole('textbox')).toBeNull();
    });

    it('is Not found for someone with no current membership once the copy has had its first pull', () => {
      // Dee left the workspace.
      setup({ userId: id('a4') });
      expect(screen.getByRole('main').textContent).toContain('Not found');
    });

    it('waits, with the skeleton, while the copy has not said who the person is', () => {
      // No membership row yet and no first pull: the role may still be on its way.
      setup({ userId: id('a9'), hasCopy: false });
      expect(screen.queryByRole('textbox')).toBeNull();
      expect(screen.getByRole('main').textContent).not.toContain('Not found');
      expect(screen.getByRole('main').querySelector('[aria-busy="true"]')).not.toBeNull();
    });

    it('waits while the local copy is loading, and while no copy is open', () => {
      setup({ store: new Store() });
      expect(screen.getByRole('main').querySelector('[aria-busy="true"]')).not.toBeNull();
      cleanup();
      setup({ withIdentity: false });
      expect(screen.getByRole('main').querySelector('[aria-busy="true"]')).not.toBeNull();
      expect(screen.getByRole('main').textContent).not.toContain('Not found');
    });
  });

  describe('renaming', () => {
    it('keeps Save off until the name changes', async () => {
      const { user } = setup();
      expect(save().getAttribute('aria-disabled')).toBe('true');
      await user.type(nameField(), '!');
      expect(save().getAttribute('aria-disabled')).toBe('false');
      await user.type(nameField(), '{Backspace}');
      expect(save().getAttribute('aria-disabled')).toBe('true');
    });

    it('sends the new name when Save is clicked, then confirms with a toast and keeps showing it', async () => {
      const { user, mutate } = setup();
      await user.clear(nameField());
      await user.type(nameField(), '  Acme Labs ');
      await user.click(save());
      expect(mutate).toHaveBeenCalledExactlyOnceWith('workspace.rename', { name: 'Acme Labs' });
      await waitFor(() => expect(toast).toHaveBeenCalledWith('Workspace renamed'));
      // Until the pull brings the name, the form shows what was saved and has nothing left to save.
      expect(nameField().value).toBe('Acme Labs');
      expect(save().getAttribute('aria-disabled')).toBe('true');
    });

    it('works from the keyboard alone: Tab to the field, type, Enter saves', async () => {
      const { user, mutate } = setup();
      // The sidebar toggle comes before the page's own content.
      while (document.activeElement !== nameField()) await user.tab();
      // Tabbing into a field selects its text: End puts the caret after it.
      await user.keyboard('{End} Labs{Enter}');
      expect(mutate).toHaveBeenCalledExactlyOnceWith('workspace.rename', { name: 'Acme Labs' });
    });

    it('reaches Save with Tab after the field, and Enter or Space on it saves', async () => {
      const { user, mutate } = setup();
      await user.type(nameField(), ' Labs');
      await user.tab();
      expect(document.activeElement).toBe(save());
      await user.keyboard('{Enter}');
      expect(mutate).toHaveBeenCalledExactlyOnceWith('workspace.rename', { name: 'Acme Labs' });
      await waitFor(() => expect(toast).toHaveBeenCalled());
      await user.type(nameField(), ' Two');
      await user.tab();
      await user.keyboard(' ');
      expect(mutate).toHaveBeenCalledTimes(2);
    });

    it('does nothing on Enter while nothing changed', async () => {
      const { user, mutate } = setup();
      await user.type(nameField(), '{Enter}');
      expect(mutate).not.toHaveBeenCalled();
    });

    it('says "Saving…" and sends once while the server has not answered', async () => {
      let answer: (outcome: MutationOutcome) => void = () => {};
      const { user, mutate } = setup({ answer: new Promise<MutationOutcome>((resolve) => (answer = resolve)) });
      await user.type(nameField(), ' Labs');
      await user.click(save());
      expect(save().textContent).toBe('Saving…');
      expect(nameField().readOnly).toBe(true);
      await user.type(nameField(), '{Enter}');
      await user.click(save());
      expect(mutate).toHaveBeenCalledOnce();
      await act(async () => answer(applied));
      await waitFor(() => expect(save().textContent).toBe('Save'));
      expect(nameField().readOnly).toBe(false);
    });

    it('stops showing the saved name once the pull has brought a name, so a later rename back is followed', async () => {
      const { user, store } = setup();
      await user.type(nameField(), ' Labs');
      await user.click(save());
      await waitFor(() => expect(toast).toHaveBeenCalled());
      const rename = (name: string) =>
        act(() => store.batch((tx) => tx.putConfirmed('workspace', { ...rows.workspace(), name })));
      rename('Acme Labs');
      expect(nameField().value).toBe('Acme Labs');
      rename('Acme');
      expect(nameField().value).toBe('Acme');
      expect(save().getAttribute('aria-disabled')).toBe('true');
      await user.type(nameField(), '!');
      expect(save().getAttribute('aria-disabled')).toBe('false');
    });

    it('follows the name in the local copy until the person types, so another client’s rename shows', async () => {
      const { store } = setup();
      expect(nameField().value).toBe('Acme');
      act(() => store.batch((tx) => tx.putConfirmed('workspace', { ...rows.workspace(), name: 'Acme Inc' })));
      expect(nameField().value).toBe('Acme Inc');
      expect(save().getAttribute('aria-disabled')).toBe('true');
    });
  });

  describe('error states', () => {
    it('puts an empty name under the field, ties it to the field, focuses it and sends nothing', async () => {
      const { user, mutate } = setup();
      await user.clear(nameField());
      await user.click(save());
      expect(mutate).not.toHaveBeenCalled();
      expect(screen.getByText('Enter a name for your workspace.')).toBeDefined();
      expect(nameField().getAttribute('aria-invalid')).toBe('true');
      expect(nameField().getAttribute('aria-describedby')).toBe(
        screen.getByText('Enter a name for your workspace.').id,
      );
      expect(document.activeElement).toBe(nameField());
    });

    it('refuses a name over 80 characters', async () => {
      const { user, mutate } = setup();
      await user.clear(nameField());
      await user.click(nameField());
      await user.paste('a'.repeat(81));
      await user.click(save());
      expect(mutate).not.toHaveBeenCalled();
      expect(screen.getByText('Use 80 characters or fewer.')).toBeDefined();
    });

    it('clears the message when the person types again', async () => {
      const { user } = setup();
      await user.clear(nameField());
      await user.click(save());
      await user.type(nameField(), 'A');
      expect(screen.queryByText('Enter a name for your workspace.')).toBeNull();
      expect(nameField().getAttribute('aria-invalid')).toBeNull();
    });

    it('announces a refusal because the person is no longer an owner, and keeps what was typed', async () => {
      const { user } = setup({ answer: rejected('forbidden') });
      await user.type(nameField(), ' Labs');
      await user.click(save());
      const alert = await screen.findByRole('alert');
      expect(alert.textContent).toBe('Only owners and admins can rename the workspace.');
      expect(nameField().value).toBe('Acme Labs');
      expect(toast).not.toHaveBeenCalled();
    });

    it('announces any other failure and lets the person try again', async () => {
      const { user, mutate } = setup({ answer: { status: 'dropped' } });
      await user.type(nameField(), ' Labs');
      await user.click(save());
      expect((await screen.findByRole('alert')).textContent).toBe("Couldn't rename the workspace. Try again.");
      await user.click(save());
      expect(mutate).toHaveBeenCalledTimes(2);
    });

    it('takes a name the server finds unusable as a field error', async () => {
      const { user } = setup({ answer: rejected('validation_failed') });
      await user.type(nameField(), ' Labs');
      await user.click(save());
      expect(await screen.findByText("This name can't be used. Enter a different one.")).toBeDefined();
      expect(document.activeElement).toBe(nameField());
    });
  });

  describe('offline', () => {
    it('disables Save with aria-disabled, keeps it focusable and says "Needs a connection" beside it', async () => {
      const { user, mutate } = setup({ online: false });
      await user.type(nameField(), ' Labs');
      expect(save().getAttribute('aria-disabled')).toBe('true');
      expect(save().hasAttribute('disabled')).toBe(false);
      const note = within(save().closest('form') as HTMLElement).getByText('Needs a connection');
      expect(save().getAttribute('aria-describedby')).toBe(note.id);
      await user.click(save());
      expect(mutate).not.toHaveBeenCalled();
    });

    it('shows the reason in a tooltip when Save gets keyboard focus', async () => {
      const { user } = setup({ online: false });
      await user.type(nameField(), ' Labs');
      await user.tab();
      expect(document.activeElement).toBe(save());
      expect((await screen.findByRole('tooltip')).textContent).toBe('Needs a connection');
    });

    it('sends nothing on Enter while offline, and enables Save again when the connection is back', async () => {
      const { user, mutate, tracker } = setup({ online: false });
      await user.type(nameField(), ' Labs{Enter}');
      expect(mutate).not.toHaveBeenCalled();
      act(() => tracker.update({ online: true }));
      expect(screen.queryByText('Needs a connection', { selector: 'p' })).toBeNull();
      expect(save().getAttribute('aria-disabled')).toBe('false');
      await user.click(save());
      expect(mutate).toHaveBeenCalledOnce();
    });

    it('keeps Save off while no engine is running (the copy is read-only until the session is confirmed)', async () => {
      const { user, mutate } = setup({ withEngine: false });
      await user.type(nameField(), ' Labs{Enter}');
      expect(save().getAttribute('aria-disabled')).toBe('true');
      expect(mutate).not.toHaveBeenCalled();
    });
  });

  describe('export', () => {
    it('offers an owner a button that starts the download of this workspace and says so in a toast', async () => {
      const { user, exportData } = setup();
      expect(screen.getByRole('heading', { level: 2, name: 'Export data' })).toBeDefined();
      expect(exportButton().getAttribute('aria-disabled')).toBe('false');
      await user.click(exportButton());
      expect(exportData).toHaveBeenCalledExactlyOnceWith(WORKSPACE);
      expect(toast).toHaveBeenCalledWith('Export requested. Your browser saves the file when it is ready.');
    });

    it('stays off for a few seconds after a click, so a double click starts one export, then works again', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        const { user, exportData } = setup();
        await user.click(exportButton());
        expect(exportButton().getAttribute('aria-disabled')).toBe('true');
        await user.click(exportButton());
        expect(exportData).toHaveBeenCalledOnce();
        expect(toast).toHaveBeenCalledOnce();
        await act(() => vi.advanceTimersByTimeAsync(EXPORT_COOLDOWN_MS));
        expect(exportButton().getAttribute('aria-disabled')).toBe('false');
        await user.click(exportButton());
        expect(exportData).toHaveBeenCalledTimes(2);
      } finally {
        vi.useRealTimers();
      }
    });

    it('does not offer it to a member, who gets Not found', () => {
      setup({ userId: BEN });
      expect(screen.queryByRole('button', { name: 'Export data' })).toBeNull();
    });

    it('does nothing while offline, says why, and works again when the connection is back', async () => {
      const { user, exportData, tracker } = setup({ online: false });
      expect(exportButton().getAttribute('aria-disabled')).toBe('true');
      expect(exportButton().getAttribute('aria-describedby')).toBeTruthy();
      expect(screen.getByRole('main').textContent).toContain('Needs a connection');
      await user.click(exportButton());
      expect(exportData).not.toHaveBeenCalled();
      expect(toast).not.toHaveBeenCalled();
      act(() => tracker.update({ online: true }));
      expect(exportButton().getAttribute('aria-disabled')).toBe('false');
      await user.click(exportButton());
      expect(exportData).toHaveBeenCalledOnce();
    });

    it('is off while no engine is running (the copy is read-only until the session is confirmed)', async () => {
      const { user, exportData } = setup({ withEngine: false });
      expect(exportButton().getAttribute('aria-disabled')).toBe('true');
      await user.click(exportButton());
      expect(exportData).not.toHaveBeenCalled();
    });
  });

  describe('deleting (#700)', () => {
    const DUE = '2027-01-06T12:00:00.000Z';
    const schedule = (store: Store, deleteAfter: string | null = DUE) =>
      act(() => store.batch((tx) => tx.putConfirmed('workspace', { ...rows.workspace(), delete_after: deleteAfter })));
    const open = () => screen.getByRole('button', { name: 'Delete workspace…' });

    it('asks for the name before it sends workspace.delete, then pulls for the date', async () => {
      const { user, mutate, pull } = setup();
      await user.click(open());
      const dialog = await screen.findByRole('alertdialog', { name: 'Delete Acme?' });
      const confirm = within(dialog).getByRole('button', { name: 'Delete workspace' });
      expect(confirm.getAttribute('aria-disabled')).toBe('true');
      await user.click(confirm);
      expect(mutate).not.toHaveBeenCalled();
      await user.type(within(dialog).getByRole('textbox', { name: 'Type Acme to confirm' }), 'Acme');
      await user.click(confirm);
      expect(mutate).toHaveBeenCalledExactlyOnceWith('workspace.delete', { name: 'Acme' });
      await waitFor(() => expect(pull).toHaveBeenCalled());
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    });

    it('keeps the dialog open and says why when the server refuses', async () => {
      const { user, pull } = setup({ answer: rejected('forbidden') });
      await user.click(open());
      const dialog = await screen.findByRole('alertdialog');
      await user.type(within(dialog).getByRole('textbox'), 'Acme');
      await user.click(within(dialog).getByRole('button', { name: 'Delete workspace' }));
      await waitFor(() =>
        expect(toast).toHaveBeenCalledWith('Only owners can delete the workspace.', { kind: 'rollback' }),
      );
      expect(screen.getByRole('alertdialog')).toBeDefined();
      expect(pull).not.toHaveBeenCalled();
    });

    it('shows the date and takes the deletion back while one is scheduled', async () => {
      const { user, store, mutate, pull } = setup();
      schedule(store);
      expect(screen.getByRole('main').textContent).toContain('Scheduled for January 6, 2027.');
      expect(screen.queryByRole('button', { name: 'Delete workspace…' })).toBeNull();
      await user.click(screen.getByRole('button', { name: 'Keep workspace' }));
      expect(mutate).toHaveBeenCalledExactlyOnceWith('workspace.restore', {});
      await waitFor(() => expect(toast).toHaveBeenCalledWith('The workspace stays'));
      expect(pull).toHaveBeenCalled();
      schedule(store, null);
      expect(open()).toBeDefined();
    });

    it.each([
      ['an owner', ANA, true],
      ['a member', BEN, false],
    ])('warns %s over every page, with the way back only for an owner', (_who, userId, offersKeep) => {
      const { store, view, wrap } = setup({ userId });
      view.rerender(wrap(<DeletionNotice />));
      expect(screen.queryByRole('status')).toBeNull();
      schedule(store);
      expect(screen.getByRole('status').textContent).toContain('will be deleted on January 6, 2027');
      expect(screen.queryByRole('button', { name: 'Keep workspace' }) !== null).toBe(offersKeep);
    });
  });

  describe('in the sidebar', () => {
    // On a page of the app: a settings page has the list of settings there.
    beforeEach(() => {
      page.pathname = '/acme/my-issues';
    });
    afterEach(() => {
      page.pathname = '/acme/settings';
    });

    it('shows the new name there as soon as the local copy has it, and never before', async () => {
      const { store, wrap, view } = setup();
      view.rerender(
        wrap(
          <>
            <LurtSidebar role="none">
              <SidebarLandmark>
                <Sidebar workspace="acme" />
              </SidebarLandmark>
            </LurtSidebar>
            <WorkspaceSettings />
          </>,
        ),
      );
      const menu = () => within(screen.getByRole('navigation', { name: 'Sidebar' }));
      expect(menu().getByRole('button', { name: 'Acme' })).toBeDefined();
      act(() => store.batch((tx) => tx.putConfirmed('workspace', { ...rows.workspace(), name: 'Acme Labs' })));
      expect(menu().getByRole('button', { name: 'Acme Labs' })).toBeDefined();
      expect(menu().queryByRole('button', { name: 'Acme' })).toBeNull();
    });
  });
});

describe('WorkspaceSettings for an admin (#715)', () => {
  afterEach(cleanup);

  it('renames the workspace, but has no export and no deletion', () => {
    setup({
      userId: BEN,
      store: sidebarStore({
        workspace_member: sidebarRows.workspace_member.map((row) =>
          row.user_id === BEN ? { ...row, role: 'admin' as const } : row,
        ),
      }),
    });
    expect(screen.getByRole('textbox', { name: 'Workspace name' })).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Export data' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Delete workspace/ })).toBeNull();
  });
});
