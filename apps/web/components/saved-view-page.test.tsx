// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { SyncRow } from '@thrustq/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { id, TEAM, WEB } from '../lib/local-db/testing';
import { listStore } from '../lib/store/list-fixture';
import { ANA, BEN } from '../lib/store/sidebar-fixture';
import type { Store } from '../lib/store/store';
import type { SyncStatus } from '../lib/sync/status';
import { isChecked } from '../lib/testing/checked';
import { setViewportWidth } from '../lib/testing/viewport';
import { CommandMenuProvider } from './command-menu-provider';
import { fakeEngine, ListProviders, pulled } from './list-view-testing';
import { SavedViewPage } from './saved-view-page';
import { ViewDialogs } from './view-dialogs';

/** What an update sends for no filters: the v2 shape, even where the stored row is the MVP's `{}` (#420). */
const EMPTY_V2 = { version: 2, match: 'all', conditions: [] };

const createIssue = vi.hoisted(() => ({ open: vi.fn() }));
vi.mock('./create-issue-provider', () => ({ useCreateIssue: () => createIssue }));
const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock('next/navigation', async () =>
  (await import('../lib/testing/search-params')).navigationMock({ useRouter: () => router }),
);

const VIEW = id('f1');
const WORKSPACE = '01939000-0000-7000-8000-000000000001';

function savedView(overrides: Partial<SyncRow<'saved_view'>> = {}): SyncRow<'saved_view'> {
  return {
    id: VIEW,
    user_id: BEN,
    workspace_id: WORKSPACE,
    name: 'Todo in Web',
    scope: 'team',
    project_id: null,
    team_id: TEAM,
    shared_with_team_id: null,
    filters: { status: ['todo'] },
    layout: 'list',
    display: null,
    created_at: '2026-12-01T08:00:00.000Z',
    updated_at: '2026-12-01T08:00:00.000Z',
    ...overrides,
  };
}

function open({
  view = savedView(),
  userId = BEN,
  status = pulled,
  store = listStore({ saved_view: [view] }),
  viewId = VIEW,
}: {
  view?: SyncRow<'saved_view'>;
  userId?: string;
  status?: SyncStatus;
  store?: Store;
  viewId?: string;
} = {}) {
  const engine = fakeEngine(status);
  render(
    <ListProviders store={store} userId={userId} engine={engine}>
      <CommandMenuProvider>
        <SavedViewPage workspace="acme" viewId={viewId} />
        <ViewDialogs workspace="acme" />
      </CommandMenuProvider>
    </ListProviders>,
  );
  return { user: userEvent.setup(), mutate: engine.mutate };
}

const rowTitles = () =>
  within(screen.getByRole('main'))
    .queryAllByRole('link')
    .map((link) => link.textContent);
const menu = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(screen.getByRole('button', { name: 'View menu' }));
  return within(await screen.findByRole('menu', { name: 'View menu' }));
};

beforeEach(() => {
  window.history.replaceState(null, '', `/acme/views/${VIEW}`);
  setViewportWidth(1440);
  router.push.mockReset();
  router.replace.mockReset();
});
afterEach(() => cleanup());

describe('SavedViewPage', () => {
  it('shows only the view’s name in the header, and its stored filters as chips', () => {
    open();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Todo in Web');
    expect(screen.getByRole('banner').textContent).not.toContain('Web /');
    const chips = within(screen.getByRole('list', { name: 'Filters' }));
    expect(chips.getByRole('button', { name: 'Status: Todo' })).toBeTruthy();
  });

  it('lists the issues of its scope that pass its filters', () => {
    open();
    // Todo issues of the team's projects Ben can see; the in-progress and backlog ones are filtered out.
    expect(rowTitles().sort()).toEqual(['Plan the quarter', 'Rotate keys', 'Wind it down']);
  });

  it('offers neither Save view nor Update view while it is as it was saved', () => {
    open();
    expect(screen.queryByRole('button', { name: 'Save view' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Update view' })).toBeNull();
  });

  it('never saves changed filters by itself: Update view appears and nothing is sent', async () => {
    const { user, mutate } = open();
    await user.click(screen.getByRole('button', { name: 'Remove Status filter' }));
    expect(screen.getByRole('button', { name: 'Update view' })).toBeTruthy();
    expect(window.location.search).toBe('?edited=1');
    expect(mutate).not.toHaveBeenCalled();
  });

  it('keeps the filters cleared, and still offers Update view, when every chip was removed', async () => {
    const { user } = open();
    await user.click(screen.getByRole('button', { name: 'Remove Status filter' }));
    expect(screen.queryByRole('list', { name: 'Filters' })).not.toBeNull();
    expect(rowTitles().length).toBeGreaterThan(3);
    expect(screen.getByRole('button', { name: 'Update view' })).toBeTruthy();
  });

  it('sends the filters and the layout on screen with Update view, and goes back to the plain address', async () => {
    const { user, mutate } = open({ view: savedView({ scope: 'my_issues', team_id: null }) });
    await user.click(screen.getByRole('button', { name: 'Remove Status filter' }));
    await user.click(screen.getByRole('button', { name: 'Update view' }));
    expect(mutate).toHaveBeenCalledWith('saved_view.update', {
      saved_view_id: VIEW,
      filters: EMPTY_V2,
      layout: 'list',
    });
    expect(window.location.search).toBe('');
  });

  it('puts focus on the Filters toggle after Update view took itself away, not on the body', async () => {
    const { user } = open({ view: savedView({ scope: 'my_issues', team_id: null }) });
    await user.click(screen.getByRole('button', { name: 'Remove Status filter' }));
    await user.click(screen.getByRole('button', { name: 'Update view' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Update view' })).toBeNull());
    await waitFor(() => expect(document.activeElement?.textContent).toMatch(/^Filter/));
  });

  it('names the tab after the view', () => {
    open();
    expect(document.title).toBe(`${savedView().name} · Thrustq`);
  });

  it('changes nothing for another person’s view, or one that does not exist: Not found', () => {
    open({ view: savedView({ user_id: ANA }) });
    expect(screen.getByRole('heading', { name: /not found/i })).toBeTruthy();
  });

  it('is Not found for an id the copy does not have, once it has had its first pull', () => {
    open({ viewId: id('f9') });
    expect(screen.getByRole('heading', { name: /not found/i })).toBeTruthy();
  });

  it('shows the skeleton, not Not found, before the first pull', () => {
    open({ viewId: id('f9'), status: { state: 'idle', pending: 0, stopped: null, hasCopy: false } });
    expect(screen.queryByRole('heading', { name: /not found/i })).toBeNull();
  });

  it('keeps working when its project was lost: no issues, no error', () => {
    open({
      view: savedView({ scope: 'project', team_id: null, project_id: id('c9'), filters: {} }),
    });
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Todo in Web');
    expect(screen.getByText('No issues in this view.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'View menu' })).toBeTruthy();
  });

  describe('the view menu', () => {
    it('offers Save as new view and, last, Delete view', async () => {
      const { user } = open();
      const items = await menu(user);
      expect(items.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
        'Save as new view',
        'Export as CSV',
        'Rename view',
        'Duplicate view',
        'Copy link',
        'Share with team',
        'Delete view',
      ]);
    });

    it('saves what is on screen as a new view of the same team, and opens it', async () => {
      const { user, mutate } = open();
      await user.click(screen.getByRole('button', { name: 'Remove Status filter' }));
      await user.click((await menu(user)).getByRole('menuitem', { name: 'Save as new view' }));
      const dialog = await screen.findByRole('dialog', { name: 'Save as new view' });
      await user.type(within(dialog).getByRole('textbox', { name: 'Name' }), 'Everything in Web{Enter}');
      await waitFor(() => expect(router.push).toHaveBeenCalled());
      expect(mutate).toHaveBeenCalledTimes(1);
      const [name, args] = mutate.mock.calls[0] as unknown as [string, Record<string, unknown>];
      expect(name).toBe('saved_view.create');
      expect(args).toMatchObject({
        name: 'Everything in Web',
        scope: 'team',
        team_id: TEAM,
        filters: {},
        layout: 'list',
      });
      expect(router.push).toHaveBeenCalledWith(`/acme/views/${args.id}`);
    });

    it('asks before deleting, then deletes and leaves for the team’s list', async () => {
      const { user, mutate } = open();
      await user.click((await menu(user)).getByRole('menuitem', { name: 'Delete view' }));
      const dialog = await screen.findByRole('alertdialog', { name: 'Delete “Todo in Web”?' });
      expect(mutate).not.toHaveBeenCalled();
      await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
      expect(mutate).not.toHaveBeenCalled();

      await user.click((await menu(user)).getByRole('menuitem', { name: 'Delete view' }));
      await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete view' }));
      await waitFor(() => expect(mutate).toHaveBeenCalledWith('saved_view.delete', { saved_view_id: VIEW }));
      expect(router.replace).toHaveBeenCalledWith(`/acme/team/${TEAM}`);
    });
  });

  describe('in the command menu', () => {
    const command = async (user: ReturnType<typeof userEvent.setup>, query: string) => {
      await user.keyboard('{Control>}k{/Control}');
      await screen.findByRole('dialog', { name: 'Command menu' });
      await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('combobox')));
      await user.keyboard(query);
    };

    it('renames the view from its page', async () => {
      const { user } = open();
      await command(user, 'rename view{Enter}');
      expect(await screen.findByRole('dialog', { name: 'Rename view' })).toBeTruthy();
    });

    it('asks before deleting', async () => {
      const { user, mutate } = open();
      await command(user, 'delete view{Enter}');
      expect(await screen.findByRole('alertdialog', { name: 'Delete “Todo in Web”?' })).toBeTruthy();
      expect(mutate).not.toHaveBeenCalled();
    });

    it('offers a reader only what a reader may do', async () => {
      const { user } = open({ view: savedView({ user_id: ANA, shared_with_team_id: TEAM }) });
      await command(user, 'view');
      const names = screen.getAllByRole('option').map((option) => option.textContent);
      expect(names.some((name) => name?.includes('Duplicate view'))).toBe(true);
      expect(names.some((name) => /Rename|Delete|sharing/.test(name ?? ''))).toBe(false);
    });
  });

  describe('a project view', () => {
    const projectView = () => savedView({ scope: 'project', team_id: null, project_id: WEB, layout: 'board' });

    it('opens in the layout it stores, and marks a switch as a change that is not saved', async () => {
      const { user, mutate } = open({ view: projectView() });
      expect(isChecked(screen.getByRole('radio', { name: 'Board' }))).toBe(true);
      expect(screen.queryByRole('button', { name: 'Update view' })).toBeNull();
      await user.click(screen.getByRole('radio', { name: 'List' }));
      expect(window.location.search).toContain('layout=list');
      expect(mutate).not.toHaveBeenCalled();
      await user.click(screen.getByRole('button', { name: 'Update view' }));
      expect(mutate).toHaveBeenCalledWith('saved_view.update', {
        saved_view_id: VIEW,
        filters: { version: 2, match: 'all', conditions: [{ field: 'status', op: 'is_any_of', values: ['todo'] }] },
        layout: 'list',
      });
    });

    it('keeps the board view in a narrow window with a mouse, like a laptop at 200% zoom (#390)', () => {
      setViewportWidth(640);
      open({ view: projectView() });
      expect(isChecked(screen.getByRole('radio', { name: 'Board' }))).toBe(true);
      expect(screen.queryByRole('button', { name: 'Update view' })).toBeNull();
    });

    it('does not count the list a phone shows for a board view as a change, and never overwrites the board', async () => {
      setViewportWidth(375, 'coarse');
      const { user, mutate } = open({ view: projectView() });
      expect(screen.queryByRole('button', { name: 'Update view' })).toBeNull();
      await user.click(screen.getByRole('button', { name: 'Remove Status filter' }));
      await user.click(screen.getByRole('button', { name: 'Update view' }));
      expect(mutate).toHaveBeenCalledWith('saved_view.update', {
        saved_view_id: VIEW,
        filters: EMPTY_V2,
        layout: 'board',
      });
    });

    it('opens Create issue in its project', async () => {
      const { user } = open({ view: projectView() });
      await user.click(
        screen.getAllByRole('banner')[0]?.querySelector('button[aria-label="Create issue"]') as HTMLElement,
      );
      expect(createIssue.open).toHaveBeenCalledWith({ projectId: WEB });
    });
  });

  // Shared views (P5, #444).
  describe('a view shared with a team', () => {
    const shared = (overrides: Partial<SyncRow<'saved_view'>> = {}) =>
      savedView({ shared_with_team_id: TEAM, ...overrides });

    it('offers the creator Share with team, which asks first and names the team, then shares it', async () => {
      const { user, mutate } = open();
      await user.click((await menu(user)).getByRole('menuitem', { name: 'Share with team' }));
      const dialog = await screen.findByRole('dialog', { name: 'Share “Todo in Web” with Web?' });
      expect(dialog.textContent).toContain('only you can change it');
      expect(mutate).not.toHaveBeenCalled();
      await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
      expect(mutate).not.toHaveBeenCalled();

      await user.click((await menu(user)).getByRole('menuitem', { name: 'Share with team' }));
      await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Share with team' }));
      await waitFor(() =>
        expect(mutate).toHaveBeenCalledWith('saved_view.set_sharing', { saved_view_id: VIEW, team_id: TEAM }),
      );
    });

    it('does not offer Share with team for My issues, which has no team', async () => {
      const { user } = open({ view: savedView({ scope: 'my_issues', team_id: null }) });
      const items = await menu(user);
      expect(items.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
        'Save as new view',
        'Export as CSV',
        'Rename view',
        'Duplicate view',
        'Copy link',
        'Delete view',
      ]);
    });

    it('offers the creator of a shared view Stop sharing instead, which asks first, then makes it personal', async () => {
      const { user, mutate } = open({ view: shared() });
      const items = await menu(user);
      expect(items.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
        'Save as new view',
        'Export as CSV',
        'Rename view',
        'Duplicate view',
        'Copy link',
        'Stop sharing',
        'Delete view',
      ]);
      await user.click(items.getByRole('menuitem', { name: 'Stop sharing' }));
      expect(mutate).not.toHaveBeenCalled();
      await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Stop sharing' }));
      await waitFor(() =>
        expect(mutate).toHaveBeenCalledWith('saved_view.set_sharing', { saved_view_id: VIEW, team_id: null }),
      );
    });

    it('says in the delete question that the team loses it', async () => {
      const { user } = open({ view: shared() });
      await user.click((await menu(user)).getByRole('menuitem', { name: 'Delete view' }));
      expect((await screen.findByRole('alertdialog')).textContent).toContain('leaves Team views for everyone in Web');
    });

    it('opens for a person it is shared with, who can only save it as a view of their own', async () => {
      const { user, mutate } = open({ view: shared({ user_id: ANA }) });
      expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Todo in Web');
      // The issues are the ones the viewer sees, whatever the creator sees.
      expect(rowTitles().sort()).toEqual(['Plan the quarter', 'Rotate keys', 'Wind it down']);
      const items = await menu(user);
      expect(items.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
        'Save as new view',
        'Export as CSV',
        'Duplicate view',
        'Copy link',
      ]);
      await user.keyboard('{Escape}');
      // Changing the filters changes what they see, never the view: there is no Update view.
      await user.click(screen.getByRole('button', { name: 'Remove Status filter' }));
      expect(screen.queryByRole('button', { name: 'Update view' })).toBeNull();
      expect(mutate).not.toHaveBeenCalled();
    });
  });
});
