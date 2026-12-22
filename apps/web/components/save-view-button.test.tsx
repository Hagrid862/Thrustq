// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useIssueFilters } from '../lib/filters/use-issue-filters';
import { TEAM, WEB } from '../lib/local-db/testing';
import { MY_ISSUES_FILTER_FIELDS, type SavedViewTarget } from '../lib/saved-views/model';
import { listStore } from '../lib/store/list-fixture';
import { BEN } from '../lib/store/sidebar-fixture';
import { setViewportWidth } from '../lib/testing/viewport';
import { FilterBar } from './filter-bar';
import { fakeEngine, ListProviders, pulled } from './list-view-testing';
import { SaveViewButton } from './save-view-button';

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock('next/navigation', async () =>
  (await import('../lib/testing/search-params')).navigationMock({ useRouter: () => router }),
);

function Page({ target, layout = 'list' }: { target: SavedViewTarget; layout?: 'list' | 'board' }) {
  const state = useIssueFilters(MY_ISSUES_FILTER_FIELDS);
  return (
    <>
      <FilterBar
        state={state}
        actions={<SaveViewButton workspace="acme" target={target} filters={state.filters} layout={layout} />}
      />
      <main id="content" tabIndex={-1} />
    </>
  );
}

function open(
  query: string,
  { target = { scope: 'my_issues' } as SavedViewTarget, status = pulled, layout = 'list' as 'list' | 'board' } = {},
) {
  window.history.replaceState(null, '', `/acme/my-issues${query}`);
  const engine = fakeEngine(status);
  render(
    <ListProviders store={listStore()} userId={BEN} engine={engine}>
      <Page target={target} layout={layout} />
    </ListProviders>,
  );
  return { user: userEvent.setup(), mutate: engine.mutate };
}

const save = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
  await user.click(screen.getByRole('button', { name: 'Save view' }));
  const popover = await screen.findByRole('dialog', { name: 'Save view' });
  if (name) await user.type(within(popover).getByRole('textbox', { name: 'Name' }), name);
  return popover;
};

beforeEach(() => {
  router.push.mockReset();
  setViewportWidth(1440);
});
afterEach(cleanup);

describe('SaveViewButton', () => {
  it('shows in the filter bar while filters are set, left of Clear filters, and not otherwise', () => {
    open('');
    expect(screen.queryByRole('button', { name: 'Save view' })).toBeNull();
    cleanup();
    open('?status=todo');
    // The chips sit in a box of their own; the buttons are beside it, in the bar.
    const bar = screen.getByRole('list', { name: 'Filters' }).parentElement?.parentElement as HTMLElement;
    const buttons = within(bar)
      .getAllByRole('button')
      .map((button) => button.textContent);
    expect(buttons.slice(-2)).toEqual(['Save view', 'Clear filters']);
  });

  it('asks for one thing, the name, and saves the scope, the filters and the layout', async () => {
    const { user, mutate } = open('?status=todo,in_progress&priority=urgent', {
      target: { scope: 'project', projectId: WEB },
      layout: 'board',
    });
    const popover = await save(user, 'Urgent in Web');
    expect(within(popover).getAllByRole('textbox')).toHaveLength(1);
    await user.click(within(popover).getByRole('button', { name: 'Save view' }));
    await waitFor(() => expect(router.push).toHaveBeenCalled());
    const [name, args] = mutate.mock.calls[0] as unknown as [string, Record<string, unknown>];
    expect(name).toBe('saved_view.create');
    expect(args).toMatchObject({
      name: 'Urgent in Web',
      scope: 'project',
      project_id: WEB,
      filters: {
        version: 2,
        match: 'all',
        conditions: [
          { field: 'status', op: 'is_any_of', values: ['todo', 'in_progress'] },
          { field: 'priority', op: 'is_any_of', values: ['urgent'] },
        ],
      },
      layout: 'board',
    });
    expect(router.push).toHaveBeenCalledWith(`/acme/views/${args.id}`);
  });

  it('saves a team’s view and a My issues view with their own scope', async () => {
    const first = open('?status=todo', { target: { scope: 'team', teamId: TEAM } });
    await save(first.user, 'Team todo{Enter}');
    await waitFor(() => expect(first.mutate).toHaveBeenCalled());
    expect((first.mutate.mock.calls[0] as unknown as unknown[])[1]).toMatchObject({
      scope: 'team',
      team_id: TEAM,
      name: 'Team todo',
    });
    cleanup();
    const second = open('?status=todo');
    await save(second.user, '  Mine  {Enter}');
    await waitFor(() => expect(second.mutate).toHaveBeenCalled());
    const args = (second.mutate.mock.calls[0] as unknown as unknown[])[1] as Record<string, unknown>;
    expect(args).toMatchObject({ scope: 'my_issues', name: 'Mine' });
    expect(args).not.toHaveProperty('project_id');
    expect(args).not.toHaveProperty('team_id');
  });

  it('refuses an empty name in the field, sends nothing and keeps the popover', async () => {
    const { user, mutate } = open('?status=todo');
    const popover = await save(user, '');
    await user.click(within(popover).getByRole('button', { name: 'Save view' }));
    expect(within(popover).getByText('Name the view.')).toBeTruthy();
    expect(within(popover).getByRole('textbox', { name: 'Name' })).toBe(document.activeElement);
    expect(mutate).not.toHaveBeenCalled();
  });

  it('closes on Cancel and on Esc without saving', async () => {
    const { user, mutate } = open('?status=todo');
    await save(user, 'Draft');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog', { name: 'Save view' })).toBeNull();
    await save(user, 'Draft');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Save view' })).toBeNull();
    expect(mutate).not.toHaveBeenCalled();
  });

  it('works offline: the view is made in the local copy and syncs later', async () => {
    const { user, mutate } = open('?status=todo', {
      status: { state: 'offline', pending: 0, stopped: null, hasCopy: true },
    });
    await save(user, 'Offline view{Enter}');
    await waitFor(() => expect(mutate).toHaveBeenCalled());
    expect(router.push).toHaveBeenCalled();
  });
});
