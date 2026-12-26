// @vitest-environment jsdom
/** The Archive (from the local copy) and the Trash (from the API) of #697, and the settings that fill the first. */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { SyncRow, TrashedIssue } from '@thrustq/shared';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { id, TEAM, WEB } from '../lib/local-db/testing';
import { StoreProvider } from '../lib/store/hooks';
import { ISSUE, issueRows } from '../lib/store/issue-fixture';
import { ANA } from '../lib/store/sidebar-fixture';
import { Store } from '../lib/store/store';
import type { SyncEngine } from '../lib/sync';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import { toast } from '../lib/toast';
import { ArchiveView } from './archive-view';
import { fakeEngine, OFFLINE } from './issue-picker-testing';
import { TeamLifecycleSettings } from './team-lifecycle-settings';
import { TrashView } from './trash-view';

const fetchTrash = vi.hoisted(() => vi.fn());
const purgeTrash = vi.hoisted(() => vi.fn());
vi.mock('../lib/issue/trash', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/issue/trash')>()),
  fetchTrash,
  purgeTrash,
}));
vi.mock('../lib/toast', () => ({ toast: vi.fn() }));

function show(ui: ReactElement, { archived = false, engine = fakeEngine().engine as SyncEngine } = {}) {
  const store = new Store();
  store.batch((tx) => {
    const [first, ...others] = issueRows.issue;
    const issue = { ...first, ...(archived ? { archived_at: '2026-12-20T10:00:00.000Z' } : {}) } as SyncRow<'issue'>;
    tx.replaceConfirmed({ ...issueRows, issue: [issue, ...others] });
    tx.setStatus('ready');
  });
  render(
    <StoreProvider store={store}>
      <SyncIdentityProvider value={{ userId: ANA, workspaceId: id('1') }}>
        <SyncEngineProvider value={engine}>{ui}</SyncEngineProvider>
      </SyncIdentityProvider>
    </StoreProvider>,
  );
  return userEvent.setup();
}

const deleted = {
  id: ISSUE,
  key: 'WEB-42',
  title: 'Fix the login',
  status: 'todo',
  status_id: null,
  project: { id: WEB },
  deleted_at: '2026-12-20T10:00:00.000Z',
  deleted_by: { id: ANA, name: 'Ana' },
  purge_at: '2099-01-01T00:00:00.000Z',
} as unknown as TrashedIssue;

beforeEach(() => {
  fetchTrash.mockReset();
  purgeTrash.mockReset();
  fetchTrash.mockResolvedValue({ ok: true, page: { items: [deleted], next_cursor: null } });
});
afterEach(cleanup);

describe('the Archive', () => {
  it('says when nothing is archived', () => {
    show(<ArchiveView workspace="acme" />);
    expect(screen.getByText('Nothing is archived.')).toBeTruthy();
  });

  it('lists an archived issue with its address and unarchives it', async () => {
    const { engine, mutate } = fakeEngine();
    const user = show(<ArchiveView workspace="acme" />, { archived: true, engine });
    const list = screen.getByRole('list', { name: 'Archived issues' });
    expect(within(list).getByRole('link', { name: 'Fix the login' }).getAttribute('href')).toBe('/acme/issue/WEB-42');
    await user.click(within(list).getByRole('button', { name: 'Unarchive WEB-42' }));
    expect(mutate).toHaveBeenCalledWith('issue.unarchive', { issue_id: ISSUE });
  });
});

describe('the Trash', () => {
  it('lists what was deleted, by whom, and restores it', async () => {
    const { engine, mutate } = fakeEngine();
    const user = show(<TrashView workspace="acme" />, { engine });
    const list = await screen.findByRole('list', { name: 'Deleted issues' });
    expect(list.textContent).toContain('Deleted by Ana');
    await user.click(within(list).getByRole('button', { name: 'Restore WEB-42' }));
    expect(mutate).toHaveBeenCalledWith('issue.restore', { issue_id: ISSUE });
    await waitFor(() => expect(screen.getByText('The trash is empty.')).toBeTruthy());
  });

  it('restores the marked issues together', async () => {
    const other = { ...deleted, id: id('d9'), key: 'WEB-9', title: 'Another' };
    fetchTrash.mockResolvedValue({ ok: true, page: { items: [deleted, other], next_cursor: null } });
    const { engine, mutate } = fakeEngine();
    const mutateMany = vi.fn(async (changes: { name: string; args: Record<string, unknown> }[]) =>
      Promise.all(changes.map(({ name, args }) => mutate(name, args))),
    );
    const user = show(<TrashView workspace="acme" />, { engine: Object.assign(engine, { mutateMany }) });
    await user.click(await screen.findByRole('checkbox', { name: 'Select all' }));
    await user.click(screen.getByRole('button', { name: 'Restore selected' }));
    await waitFor(() => expect(screen.getByText('The trash is empty.')).toBeTruthy());
    expect(mutate.mock.calls).toEqual([
      ['issue.restore', { issue_id: ISSUE }],
      ['issue.restore', { issue_id: id('d9') }],
    ]);
  });

  it('empties the trash for an owner after a question, request by request until nothing is left', async () => {
    purgeTrash
      .mockResolvedValueOnce({ ok: true, purged: [ISSUE], more: true })
      .mockResolvedValueOnce({ ok: true, purged: [id('d9')], more: false });
    const user = show(<TrashView workspace="acme" />);
    await user.click(await screen.findByRole('button', { name: 'Trash actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Empty trash' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Empty the trash?' });
    expect(purgeTrash).not.toHaveBeenCalled();
    fetchTrash.mockResolvedValue({ ok: true, page: { items: [], next_cursor: null } });
    await user.click(within(dialog).getByRole('button', { name: 'Empty trash' }));
    await waitFor(() => expect(screen.getByText('The trash is empty.')).toBeTruthy());
    expect(purgeTrash.mock.calls).toEqual([
      [id('1'), undefined],
      [id('1'), undefined],
    ]);
  });

  it('removes only the marked issues for good', async () => {
    purgeTrash.mockResolvedValue({ ok: true, purged: [ISSUE], more: false });
    const user = show(<TrashView workspace="acme" />);
    await user.click(await screen.findByRole('checkbox', { name: 'Select WEB-42' }));
    await user.click(screen.getByRole('button', { name: 'Trash actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Delete for good' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Delete 1 issue for good?' });
    await user.click(within(dialog).getByRole('button', { name: 'Delete for good' }));
    await waitFor(() => expect(purgeTrash).toHaveBeenCalledWith(id('1'), [ISSUE]));
  });

  it('sends more than a request holds in several, and says what stayed', async () => {
    const many = Array.from({ length: 201 }, (_, index) => ({
      ...deleted,
      id: id(`f${index}`),
      key: `WEB-${100 + index}`,
      title: `Issue ${index}`,
    }));
    fetchTrash.mockResolvedValue({ ok: true, page: { items: many, next_cursor: null } });
    // The last one is of an archived project: the server leaves it.
    purgeTrash
      .mockResolvedValueOnce({ ok: true, purged: many.slice(0, 200).map((issue) => issue.id), more: false })
      .mockResolvedValueOnce({ ok: true, purged: [], more: false });
    const user = show(<TrashView workspace="acme" />);
    await user.click(await screen.findByRole('checkbox', { name: 'Select all' }));
    await user.click(screen.getByRole('button', { name: 'Trash actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Delete for good' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Delete 201 issues for good?' });
    await user.click(within(dialog).getByRole('button', { name: 'Delete for good' }));
    await waitFor(() => expect(purgeTrash).toHaveBeenCalledTimes(2));
    expect(purgeTrash.mock.calls.map(([, ids]) => ids.length)).toEqual([200, 1]);
    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith(
        '200 issues removed for good. 1 issue not removed: the project is archived, or the trash changed.',
      ),
    );
  }, 30_000);

  it('cannot restore without a connection', async () => {
    const { engine, mutate } = fakeEngine(undefined, OFFLINE);
    const user = show(<TrashView workspace="acme" />, { engine });
    const restore = await screen.findByRole('button', { name: 'Restore WEB-42' });
    expect(restore.getAttribute('aria-disabled')).toBe('true');
    await user.click(restore);
    expect(mutate).not.toHaveBeenCalled();
  });

  it('offers to try again when the list cannot be read', async () => {
    fetchTrash.mockResolvedValueOnce({ ok: false, offline: false });
    const user = show(<TrashView workspace="acme" />);
    await user.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('list', { name: 'Deleted issues' })).toBeTruthy();
  });
});

describe('the "Old issues" section of team settings', () => {
  it('starts off, and sends what is picked', async () => {
    const { engine, mutate } = fakeEngine();
    const user = show(<TeamLifecycleSettings teamId={TEAM} />, { engine });
    expect(screen.getByRole('button', { name: 'Auto-archive: Off' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Auto-close: Off' }));
    await user.click(await screen.findByRole('option', { name: 'After 3 months' }));
    expect(mutate).toHaveBeenCalledWith('team.set_lifecycle_settings', { team_id: TEAM, auto_close_months: 3 });
  });

  it('is disabled without a connection', () => {
    const { engine } = fakeEngine(undefined, OFFLINE);
    show(<TeamLifecycleSettings teamId={TEAM} />, { engine });
    expect(screen.getByRole('button', { name: 'Auto-close: Off' }).getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByText('Needs a connection')).toBeTruthy();
  });

  it('says why a change was not taken', async () => {
    const { engine } = fakeEngine({ status: 'rejected', code: 'forbidden', message: 'no' } as never);
    const user = show(<TeamLifecycleSettings teamId={TEAM} />, { engine });
    await user.click(screen.getByRole('button', { name: 'Auto-archive: Off' }));
    await user.click(await screen.findByRole('option', { name: 'After 1 month' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Only owners and admins can change this.');
  });
});
