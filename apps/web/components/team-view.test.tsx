// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { id, rows, TEAM, WEB } from '../lib/local-db/testing';
import { listStore } from '../lib/store/list-fixture';
import { ANA, BEN, CAL, OTHER_TEAM, SECURITY, sidebarRows } from '../lib/store/sidebar-fixture';
import type { Store } from '../lib/store/store';
import type { SyncStatus } from '../lib/sync/status';
import { setViewportWidth } from '../lib/testing/viewport';
import { optionTexts } from './issue-picker-testing';
import { fakeEngine, ListProviders, pulled } from './list-view-testing';
import { TeamView } from './team-view';

const createIssue = vi.hoisted(() => ({ open: vi.fn() }));
vi.mock('./create-issue-provider', () => ({ useCreateIssue: () => createIssue }));
vi.mock('next/navigation', async () => (await import('../lib/testing/search-params')).navigationMock());

function open(
  teamId: string,
  { store = listStore(), userId = BEN, status = pulled }: { store?: Store; userId?: string; status?: SyncStatus } = {},
) {
  render(
    <ListProviders store={store} userId={userId} engine={fakeEngine(status)}>
      <TeamView workspace="acme" teamId={teamId} />
    </ListProviders>,
  );
  return userEvent.setup();
}

const rowTitles = () =>
  within(screen.getByRole('main'))
    .queryAllByRole('link')
    .map((link) => link.textContent);
const rowFor = (title: string) => screen.getByRole('link', { name: title }).closest('[data-issue-id]') as HTMLElement;

beforeEach(() => {
  window.history.replaceState(null, '', '/acme/team');
  setViewportWidth(1440);
  createIssue.open.mockReset();
});
afterEach(() => cleanup());

describe('TeamView', () => {
  it('is titled with the team’s name', () => {
    open(TEAM);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Web');
  });

  it('lists every issue of the team’s visible projects, assigned to anyone or no one', () => {
    open(TEAM);
    // Ben can't see the private Ops project, which the copy holds; Mobile belongs to another team.
    expect(rowTitles().sort()).toEqual([
      'Fix the login',
      'Pick a font',
      'Plan the quarter',
      'Rotate keys',
      'Wind it down',
    ]);
  });

  it('keeps the issues of an archived project, with its own ID', () => {
    open(TEAM);
    expect(within(rowFor('Wind it down')).getByText('OLD-1')).toBeTruthy();
  });

  it('shows an owner the private project too', () => {
    open(TEAM, { userId: ANA });
    expect(rowTitles()).toContain('Restore the backup');
  });

  it('shows each row’s own ID and the assignee, not a Project column', () => {
    open(TEAM);
    const row = within(rowFor('Rotate keys'));
    expect(row.getByText('SEC-1')).toBeTruthy();
    expect(row.getByRole('button', { name: 'Assignee: Ben' })).toBeTruthy();
    expect(row.queryByText('Security')).toBeNull();
    expect(within(rowFor('Pick a font')).getByRole('button', { name: 'Assignee: Unassigned' })).toBeTruthy();
  });

  it('offers A the people of the selected issue’s own project, not of the first one', async () => {
    // Cal is in team Web, so Triage (public) lists him; the private Security project lists only its members.
    const store = listStore({
      team_member: [...sidebarRows.team_member, { ...rows.teamMember(id('b9')), user_id: CAL }],
      workspace_member: sidebarRows.workspace_member,
    });
    const user = open(TEAM, { store });
    const select = async (title: string) => {
      for (let step = 0; step < 6 && rowFor(title).getAttribute('data-selected') === null; step++) {
        await user.keyboard('j');
      }
    };
    await select('Rotate keys');
    await user.keyboard('a');
    const names = () => optionTexts(screen.getByRole('listbox', { name: 'Assign to' }));
    expect(names()).toEqual(['Assign to me', 'Unassigned', 'Ana', 'Ben']);
    await user.keyboard('{Escape}');
    await select('Fix the login');
    await user.keyboard('a');
    expect(names()).toEqual(['Assign to me', 'Unassigned', 'Ana', 'Ben', 'Cal']);
  });

  it('opens Create issue in the team’s Triage project, from the toolbar and from a group’s "+"', async () => {
    const user = open(TEAM);
    await user.click(screen.getByRole('banner').querySelector('button[aria-label="Create issue"]') as HTMLElement);
    expect(createIssue.open).toHaveBeenLastCalledWith({ projectId: WEB });
    await user.click(screen.getByRole('button', { name: 'Create Backlog issue' }));
    expect(createIssue.open).toHaveBeenLastCalledWith({ projectId: WEB, status: 'backlog' });
  });

  it('says there are no issues, and offers Create issue, for a team with none', async () => {
    const user = open(OTHER_TEAM, { userId: ANA, store: listStore({ issue: [] }) });
    const main = within(screen.getByRole('main'));
    expect(main.getByText('No issues yet.')).toBeTruthy();
    await user.click(main.getByRole('button', { name: 'Create issue' }));
    expect(createIssue.open).toHaveBeenLastCalledWith({ projectId: sidebarRows.team[1]?.default_project_id });
  });

  describe('a team the person can’t open', () => {
    it('is Not found for a team they are not in, and for one that does not exist', () => {
      open(OTHER_TEAM);
      expect(screen.getByText('Not found')).toBeTruthy();
      cleanup();
      open(id('ff'), { userId: CAL });
      expect(screen.getByText('Not found')).toBeTruthy();
    });

    it('waits, instead of saying Not found, until the copy has had its first pull', () => {
      open(OTHER_TEAM, { status: { ...pulled, hasCopy: false } });
      expect(screen.queryByText('Not found')).toBeNull();
      expect(screen.getByRole('main').querySelector('[aria-busy]')).not.toBeNull();
    });
  });
});

describe('TeamView filters', () => {
  const at = (query: string) => window.history.replaceState(null, '', `/acme/team?${query}`);

  it('filters across the team’s projects, by project', () => {
    at(`project=${SECURITY}`);
    open(TEAM);
    expect(rowTitles()).toEqual(['Rotate keys']);
    expect(
      within(screen.getByRole('list', { name: 'Filters' })).getByRole('button', { name: 'Project: Security' }),
    ).toBeTruthy();
  });

  it('filters by assignee, the unassigned included', () => {
    at(`assignee=${BEN},none`);
    open(TEAM);
    expect(rowTitles().sort()).toEqual(['Fix the login', 'Pick a font', 'Rotate keys', 'Wind it down']);
  });

  it('says no issues match, and clears the filters', async () => {
    at('status=done');
    const user = open(TEAM);
    expect(screen.getByText('No issues match these filters.')).toBeTruthy();
    await user.click(
      within(screen.getByRole('main')).getAllByRole('button', { name: 'Clear filters' })[0] as HTMLElement,
    );
    expect(rowTitles()).toContain('Fix the login');
    expect(window.location.search).toBe('');
  });

  it('shows the filters count on the Filter toggle', () => {
    at('status=todo,backlog&priority=none');
    open(TEAM);
    expect(screen.getByRole('button', { name: /Filter.*3 selected/ })).toBeTruthy();
  });
});
