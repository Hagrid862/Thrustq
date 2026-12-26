// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DEFAULT_DISPLAY_OPTIONS } from '@thrustq/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetAnnouncements } from '../lib/announce';
import { resetCollapsedForTests } from '../lib/filters/panel-sections';
import { rows, TEAM, WEB } from '../lib/local-db/testing';
import { addRecentSearch, forgetRecentSearches, recentSearches } from '../lib/search/recent';
import { SEARCH_PAGE_SIZE, searchProjects } from '../lib/search/results';
import { Query } from '../lib/store';
import { listRows, listStore } from '../lib/store/list-fixture';
import { BEN, sidebarRows } from '../lib/store/sidebar-fixture';
import { setViewportWidth } from '../lib/testing/viewport';
import { FiltersLayout } from './filters-panel';
import { IssueBoard } from './issue-board';
import { fakeEngine, ListProviders, pulled } from './list-view-testing';
import { SearchPage } from './search-page';
import { TeamView } from './team-view';

vi.mock('./create-issue-provider', () => ({ useCreateIssue: () => ({ open: vi.fn() }) }));
vi.mock('next/navigation', async () => (await import('../lib/testing/search-params')).navigationMock());

const owner = { userId: BEN, workspaceId: sidebarRows.workspace[0]?.id as string };

function open(search = '', store = listStore()) {
  window.history.replaceState(null, '', `/acme/search${search}`);
  render(
    <ListProviders store={store} userId={BEN} engine={fakeEngine(pulled)}>
      <SearchPage workspace="acme" />
    </ListProviders>,
  );
  return userEvent.setup();
}

const field = () => screen.getByRole('searchbox', { name: 'Search issues and projects' }) as HTMLInputElement;
const section = (name: string) => screen.queryByRole('region', { name });
const links = (name: string) =>
  within(screen.getByRole('region', { name }))
    .getAllByRole('link')
    .map((link) => link.textContent);

beforeEach(() => {
  window.localStorage.clear();
  resetCollapsedForTests();
  resetAnnouncements();
  setViewportWidth(1440);
});
afterEach(cleanup);

describe('the search page', () => {
  it('starts in the field with a hint, and finds issues and projects as words are typed', async () => {
    const user = open();
    expect(document.activeElement).toBe(field());
    expect(screen.getByText('Search issues and projects')).toBeTruthy();
    expect(section('Issues')).toBeNull();

    await user.type(field(), 'login');
    expect(links('Issues')).toEqual([expect.stringContaining('Fix the login')]);
    expect(section('Projects')).toBeNull();
    await waitFor(() => expect(window.location.search).toBe('?q=login'));

    await user.clear(field());
    await user.type(field(), 'webs');
    expect(links('Projects')).toEqual([expect.stringContaining('Website')]);
  });

  it('reads the words and the filters of the address, and lists by the filters alone', async () => {
    const user = open('?q=the&status=in_progress');
    expect(field().value).toBe('the');
    expect(links('Issues')).toEqual([expect.stringContaining('Fix the login')]);
    await user.clear(field());
    expect(links('Issues')).toEqual([expect.stringContaining('Fix the login')]);
    await waitFor(() => expect(window.location.search).toBe('?status=in_progress'));
  });

  it('says nothing was found, and offers to clear the filters there and in the bar', async () => {
    const user = open('?status=canceled');
    expect(screen.getByText('No issues match these filters')).toBeTruthy();
    await user.type(field(), 'zzz');
    expect(screen.getByText('Nothing found for “zzz”')).toBeTruthy();
    const clear = screen.getAllByRole('button', { name: 'Clear filters' });
    expect(clear).toHaveLength(2);
    await user.click(clear[1] as HTMLElement);
    expect(screen.queryByRole('button', { name: 'Clear filters' })).toBeNull();
  });

  it('waits for the first pull before it says that nothing was found', () => {
    window.history.replaceState(null, '', '/acme/search?q=zzz');
    const engine = fakeEngine({ ...pulled, state: 'syncing', hasCopy: false });
    render(
      <ListProviders store={listStore()} userId={BEN} engine={engine}>
        <SearchPage workspace="acme" />
      </ListProviders>,
    );
    expect(screen.queryByText('Nothing found for “zzz”')).toBeNull();
  });

  it('walks from the field to the results and back with the arrows', async () => {
    const user = open();
    await user.type(field(), 'the');
    const results = within(screen.getByRole('region', { name: 'Issues' })).getAllByRole('link');
    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(results[0]);
    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(results[1]);
    await user.keyboard('{ArrowUp}{ArrowUp}');
    expect(document.activeElement).toBe(field());
    await user.keyboard('{Escape}');
    expect(field().value).toBe('');
  });

  it('keeps a search on Enter, offers it again, and forgets it on request', async () => {
    const user = open();
    await user.type(field(), 'login{Enter}');
    expect(recentSearches(owner)).toEqual(['login']);
    await user.clear(field());
    await user.click(
      within(screen.getByRole('region', { name: 'Recent searches' })).getByRole('button', { name: 'login' }),
    );
    expect(field().value).toBe('login');
    await user.clear(field());
    await user.click(screen.getByRole('button', { name: 'Remove “login” from recent searches' }));
    expect(recentSearches(owner)).toEqual([]);
    expect(section('Recent searches')).toBeNull();
  });

  it('draws the first page of many results, and more on request', async () => {
    const many = Array.from({ length: SEARCH_PAGE_SIZE + 5 }, (_, index) => ({
      ...rows.issue(`00000000-0000-4000-8000-${String(index).padStart(12, '0')}`, WEB, 100 + index),
      title: `Paginate ${index}`,
    }));
    const user = open('?q=paginate', listStore({ issue: [...listRows.issue, ...many] }));
    expect(links('Issues')).toHaveLength(SEARCH_PAGE_SIZE);
    await user.click(screen.getByRole('button', { name: 'Show more' }));
    expect(links('Issues')).toHaveLength(SEARCH_PAGE_SIZE + 5);
    expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull();
  });
});

describe('recent searches', () => {
  it('holds the last eight, newest first, each once', () => {
    for (let index = 0; index < 10; index++) addRecentSearch(owner, ` search ${index} `);
    addRecentSearch(owner, 'SEARCH 5');
    addRecentSearch(owner, '   ');
    const held = recentSearches(owner);
    expect(held).toHaveLength(8);
    expect(held.slice(0, 2)).toEqual(['SEARCH 5', 'search 9']);
    expect(held).not.toContain('search 5');
  });

  it('forgets every account but the one kept', () => {
    const other = { userId: 'someone', workspaceId: owner.workspaceId };
    addRecentSearch(owner, 'mine');
    addRecentSearch(other, 'theirs');
    forgetRecentSearches([owner]);
    expect(recentSearches(owner)).toEqual(['mine']);
    expect(recentSearches(other)).toEqual([]);
    forgetRecentSearches();
    expect(recentSearches(owner)).toEqual([]);
  });
});

describe('project search', () => {
  it('lists only projects the person may see', () => {
    const query = new Query(listStore());
    expect(searchProjects(query, BEN, 'ops')).toEqual([]);
    expect(searchProjects(query, BEN, 'sec').map((hit) => hit.project.name)).toEqual(['Security']);
    expect(searchProjects(query, BEN, '  ')).toEqual([]);
  });
});

describe('find in view', () => {
  function openList() {
    window.history.replaceState(null, '', '/acme/team');
    render(
      <ListProviders store={listStore()} userId={BEN} engine={fakeEngine(pulled)}>
        <TeamView workspace="acme" teamId={TEAM} />
      </ListProviders>,
    );
    return userEvent.setup();
  }
  const titles = () =>
    within(screen.getByRole('main'))
      .queryAllByRole('link')
      .map((link) => link.textContent ?? '');

  it('leaves ⌘F to the browser where there is no list to narrow', async () => {
    window.history.replaceState(null, '', '/acme/team');
    render(
      <ListProviders store={listStore({ issue: [] })} userId={BEN} engine={fakeEngine(pulled)}>
        <TeamView workspace="acme" teamId={TEAM} />
      </ListProviders>,
    );
    await userEvent.setup().keyboard('{Control>}f{/Control}');
    expect(screen.queryByRole('searchbox', { name: 'Find in view' })).toBeNull();
  });

  it('counts the cards a board shows, not those of its hidden columns', async () => {
    render(
      <ListProviders store={listStore()} userId={BEN} engine={fakeEngine(pulled)}>
        <FiltersLayout panel={null}>
          <IssueBoard
            scope={{ teamId: TEAM }}
            workspace="acme"
            options={{ ...DEFAULT_DISPLAY_OPTIONS, hidden_columns: ['status:in_progress'] }}
          />
        </FiltersLayout>
      </ListProviders>,
    );
    const user = userEvent.setup();
    await user.keyboard('{Control>}f{/Control}');
    await user.type(screen.getByRole('searchbox', { name: 'Find in view' }), 'fix the login');
    const bar = document.querySelector<HTMLElement>('[data-find-bar]') as HTMLElement;
    expect(within(bar).getByRole('status').textContent).toBe('No matches');
  });

  it('narrows the list by title and ID with ⌘F, says how many, and Esc brings everything back', async () => {
    const user = openList();
    const all = titles().length;
    await user.keyboard('{Control>}f{/Control}');
    const input = screen.getByRole('searchbox', { name: 'Find in view' });
    expect(document.activeElement).toBe(input);
    await user.type(input, 'rotate');
    expect(titles()).toEqual([expect.stringContaining('Rotate keys')]);
    const bar = () => document.querySelector<HTMLElement>('[data-find-bar]');
    expect(within(bar() as HTMLElement).getByRole('status').textContent).toBe('1 match');
    expect(window.location.search).toBe('');

    await user.clear(input);
    await user.type(input, 'nothing like it');
    expect(screen.getByText('No issues in this view match “nothing like it”.')).toBeTruthy();

    await user.keyboard('{Escape}');
    expect(bar()).toBeNull();
    expect(titles()).toHaveLength(all);
  });
});
