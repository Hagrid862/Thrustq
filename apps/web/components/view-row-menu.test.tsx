// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DEFAULT_DISPLAY_OPTIONS, type SyncRow } from '@thrustq/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { id, TEAM } from '../lib/local-db/testing';
import { isLeaving, unmarkLeaving } from '../lib/saved-views/dialogs';
import { listStore } from '../lib/store/list-fixture';
import { ANA, BEN } from '../lib/store/sidebar-fixture';
import { setViewportWidth } from '../lib/testing/viewport';
import { fakeEngine, ListProviders, pulled } from './list-view-testing';
import { ViewDialogs } from './view-dialogs';
import { ViewRowMenu } from './view-row-menu';

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock('next/navigation', async () =>
  (await import('../lib/testing/search-params')).navigationMock({ useRouter: () => router }),
);

const VIEW = id('f1');

function savedView(overrides: Partial<SyncRow<'saved_view'>> = {}): SyncRow<'saved_view'> {
  return {
    id: VIEW,
    user_id: BEN,
    workspace_id: '01939000-0000-7000-8000-000000000001',
    name: 'Todo in Web',
    scope: 'team',
    project_id: null,
    team_id: TEAM,
    shared_with_team_id: null,
    filters: { status: ['todo'] },
    layout: 'board',
    display: { ...DEFAULT_DISPLAY_OPTIONS, group_by: 'assignee' },
    created_at: '2026-12-01T08:00:00.000Z',
    updated_at: '2026-12-01T08:00:00.000Z',
    ...overrides,
  };
}

async function open(view = savedView(), path = '/acme/my-issues') {
  window.history.replaceState(null, '', path);
  const engine = fakeEngine(pulled);
  render(
    <ListProviders store={listStore({ saved_view: [view] })} userId={BEN} engine={engine}>
      <ViewRowMenu workspace="acme" view={view} userId={BEN} />
      <ViewDialogs workspace="acme" />
      <main id="content" tabIndex={-1} />
    </ListProviders>,
  );
  const user = userEvent.setup();
  const menu = async () => {
    await user.click(screen.getByRole('button', { name: 'Options of the view Todo in Web' }));
    return within(await screen.findByRole('menu'));
  };
  const items = async () => (await menu()).getAllByRole('menuitem').map((item) => item.textContent);
  const pick = async (name: string) => user.click((await menu()).getByRole('menuitem', { name }));
  return { user, mutate: engine.mutate, items, pick };
}

const calls = (mutate: ReturnType<typeof fakeEngine>['mutate']) =>
  mutate.mock.calls as unknown as [string, Record<string, unknown>][];

beforeEach(() => {
  router.push.mockReset();
  router.replace.mockReset();
  unmarkLeaving(VIEW);
  setViewportWidth(1440);
});
afterEach(cleanup);

describe('the menu of a saved view in the sidebar', () => {
  it('offers its creator everything, pinning included', async () => {
    const { items } = await open();
    expect(await items()).toEqual([
      'Rename view',
      'Duplicate view',
      'Copy link',
      'Add to favorites',
      'Share with team',
      'Delete view',
    ]);
  });

  it('offers a person it is shared with no rename, sharing or delete', async () => {
    const { items } = await open(savedView({ user_id: ANA, shared_with_team_id: TEAM }));
    expect(await items()).toEqual(['Duplicate view', 'Copy link', 'Add to favorites']);
  });

  it('renames the view, starting from its name, and refuses an empty one', async () => {
    const { user, mutate, pick } = await open();
    await pick('Rename view');
    const dialog = await screen.findByRole('dialog', { name: 'Rename view' });
    const name = within(dialog).getByRole('textbox', { name: 'Name' }) as HTMLInputElement;
    expect(name.value).toBe('Todo in Web');
    await user.clear(name);
    await user.type(name, '{Enter}');
    expect(mutate).not.toHaveBeenCalled();
    await user.type(name, 'Open work{Enter}');
    await waitFor(() =>
      expect(mutate).toHaveBeenCalledWith('saved_view.update', { saved_view_id: VIEW, name: 'Open work' }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Rename view' })).toBeNull());
  });

  it('duplicates the stored view as a personal one, with its filters, layout and display, and opens it', async () => {
    const { mutate, pick } = await open(savedView({ user_id: ANA, shared_with_team_id: TEAM }));
    await pick('Duplicate view');
    await waitFor(() => expect(router.push).toHaveBeenCalled());
    const [create, display, ...rest] = calls(mutate);
    expect(create?.[0]).toBe('saved_view.create');
    expect(create?.[1]).toMatchObject({
      name: 'Todo in Web (copy)',
      scope: 'team',
      team_id: TEAM,
      layout: 'board',
      filters: { version: 2, match: 'all', conditions: [{ field: 'status', op: 'is_any_of', values: ['todo'] }] },
    });
    expect(display?.[1]).toMatchObject({ saved_view_id: create?.[1].id, display: { group_by: 'assignee' } });
    // A copy of a shared view is not shared.
    expect(rest).toEqual([]);
    expect(router.push).toHaveBeenCalledWith(`/acme/views/${create?.[1].id}`);
  });

  it('deletes after asking, and stays on the page when it is not the view’s own', async () => {
    const { user, mutate, pick } = await open();
    await pick('Delete view');
    const dialog = await screen.findByRole('alertdialog', { name: 'Delete “Todo in Web”?' });
    expect(mutate).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Delete view' }));
    await waitFor(() => expect(mutate).toHaveBeenCalledWith('saved_view.delete', { saved_view_id: VIEW }));
    expect(router.replace).not.toHaveBeenCalled();
    expect(isLeaving(VIEW)).toBe(false);
  });

  it('leaves the view’s own page before deleting it, so it never says Not found', async () => {
    const { user, mutate, pick } = await open(savedView(), `/acme/views/${VIEW}`);
    await pick('Delete view');
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete view' }));
    await waitFor(() => expect(mutate).toHaveBeenCalled());
    expect(router.replace).toHaveBeenCalledWith(`/acme/team/${TEAM}`);
    expect(isLeaving(VIEW)).toBe(true);
  });
});
