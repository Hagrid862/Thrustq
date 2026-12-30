// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useIssueFilters } from '../lib/filters/use-issue-filters';
import { TEAM, WEB } from '../lib/local-db/testing';
import { MY_ISSUES_FILTER_FIELDS, type SavedViewTarget } from '../lib/saved-views/model';
import { listStore } from '../lib/store/list-fixture';
import { BEN, SECURITY } from '../lib/store/sidebar-fixture';
import { setViewportWidth } from '../lib/testing/viewport';
import { clearToasts, getToasts } from '../lib/toast';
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
  clearToasts();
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

  it('says why filters past a view’s limits can’t be saved, and sends nothing', async () => {
    // An address can hold more than the groups dialog lets anyone build.
    const groups = Array.from({ length: 11 }, (_, day) => {
      const due = `2026-01-${String(day + 1).padStart(2, '0')}..`;
      const group = { match: 'all', conditions: [{ field: 'due_date', op: 'is_any_of', values: [due] }] };
      return `g=${encodeURIComponent(JSON.stringify(group))}`;
    });
    const { user, mutate } = open(`?${groups.join('&')}`);
    await save(user, 'Too much');
    await user.keyboard('{Enter}');

    await waitFor(() => expect(getToasts().map((entry) => entry.text)).toEqual([expect.stringContaining('10 groups')]));
    expect(mutate).not.toHaveBeenCalled();
    expect(router.push).not.toHaveBeenCalled();
  });

  it('works offline: the view is made in the local copy and syncs later', async () => {
    const { user, mutate } = open('?status=todo', {
      status: { state: 'offline', pending: 0, stopped: null, hasCopy: true },
    });
    await save(user, 'Offline view{Enter}');
    await waitFor(() => expect(mutate).toHaveBeenCalled());
    expect(router.push).toHaveBeenCalled();
  });

  it('can share the new view with the team at once, saying who will see it; off to start with', async () => {
    const { user, mutate } = open('?status=todo', { target: { scope: 'team', teamId: TEAM } });
    const popover = await save(user, 'Web todo');
    const share = within(popover).getByRole('switch', { name: 'Share with Web' });
    expect(share.getAttribute('aria-checked')).toBe('false');
    expect(popover.textContent).not.toContain('will see it');
    await user.click(share);
    expect(popover.textContent).toContain('Everyone in Web will see it under Team views.');
    await user.click(within(popover).getByRole('button', { name: 'Save view' }));
    await waitFor(() => expect(router.push).toHaveBeenCalled());
    const calls = mutate.mock.calls as unknown as [string, Record<string, unknown>][];
    expect(calls.map(([name]) => name)).toEqual(['saved_view.create', 'saved_view.set_sharing']);
    expect(calls[1]?.[1]).toEqual({ saved_view_id: calls[0]?.[1].id, team_id: TEAM });
  });

  it('sends no sharing while the switch is off, and offers none for My issues', async () => {
    const { user, mutate } = open('?status=todo', { target: { scope: 'team', teamId: TEAM } });
    const popover = await save(user, 'Mine alone');
    await user.click(within(popover).getByRole('button', { name: 'Save view' }));
    await waitFor(() => expect(router.push).toHaveBeenCalled());
    expect(mutate).toHaveBeenCalledTimes(1);
    cleanup();
    const mine = open('?status=todo');
    expect(within(await save(mine.user, '')).queryByRole('switch')).toBeNull();
  });

  it('says that only people who see a private project will see its shared view', async () => {
    const { user } = open('?status=todo', { target: { scope: 'project', projectId: SECURITY } });
    const popover = await save(user, '');
    await user.click(within(popover).getByRole('switch', { name: 'Share with Web' }));
    expect(popover.textContent).toContain('People in Web who can see this private project will see it');
  });
});
