// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { id } from '../lib/local-db/testing';
import { StoreProvider } from '../lib/store/hooks';
import { ANA, BEN, OLD, sidebarRows, sidebarStore, WEBSITE, WORKSPACE } from '../lib/store/sidebar-fixture';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import { setViewportWidth } from '../lib/testing/viewport';
import { fakeEngine } from './issue-picker-testing';
import { ProjectsPage } from './projects-page';

// #696: the projects page, `/{workspace}/projects`.

vi.mock('next/navigation', () => ({
  usePathname: () => '/acme/projects',
  useParams: () => ({ workspace: 'acme' }),
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock('../lib/toast', () => ({ toast: vi.fn() }));

const at = '2026-12-09T09:00:00.000Z';

function setup(userId = ANA) {
  const fake = fakeEngine();
  const user = userEvent.setup();
  const store = sidebarStore({
    project: sidebarRows.project.map((row) =>
      row.id === WEBSITE ? { ...row, status: 'in_progress', priority: 'high', lead_id: BEN } : row,
    ),
    project_update: [
      {
        id: id('f1'),
        workspace_id: WORKSPACE,
        project_id: WEBSITE,
        author_id: BEN,
        health: 'at_risk',
        body: 'Late',
        edited_at: null,
        created_at: at,
      },
    ],
  });
  render(
    <StoreProvider store={store}>
      <SyncIdentityProvider value={{ userId, workspaceId: WORKSPACE }}>
        <SyncEngineProvider value={fake.engine}>
          <ProjectsPage workspace="acme" />
        </SyncEngineProvider>
      </SyncIdentityProvider>
    </StoreProvider>,
  );
  return { user, mutate: fake.mutate };
}

const shown = () =>
  within(screen.getByRole('table', { name: 'Projects' }))
    .getAllByRole('rowheader')
    .map((cell) => within(cell).getByRole('link').textContent);

describe('ProjectsPage', () => {
  beforeEach(() => setViewportWidth(1440));
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    window.localStorage.clear();
  });

  it('remembers the sort and the filters for the next visit (#775)', async () => {
    const { user } = setup();
    await user.click(screen.getByRole('button', { name: 'Name' }));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Status' }), 'in_progress');
    cleanup();
    setup();
    expect(shown()).toEqual(['Website']);
    expect((screen.getByRole('combobox', { name: 'Status' }) as HTMLSelectElement).value).toBe('in_progress');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Status' }), '');
    expect(shown()).toEqual(['Website', 'Triage', 'Security', 'Ops', 'Mobile']);
  });

  it('ignores a remembered team that no project has, and anything unreadable (#775)', () => {
    window.localStorage.setItem(`thrustq:projects-view:${WORKSPACE}`, '{"filters":{"teamId":"gone","status":"nope"}}');
    setup();
    expect(shown()).toHaveLength(5);
    cleanup();
    window.localStorage.setItem(`thrustq:projects-view:${WORKSPACE}`, 'not json');
    setup();
    expect(shown()).toHaveLength(5);
  });

  it('lists the projects the person can see, by name, without the archived ones', () => {
    setup();
    expect(shown()).toEqual(['Mobile', 'Ops', 'Security', 'Triage', 'Website']);
    const row = screen.getByRole('row', { name: /Website/ });
    for (const text of ['Web', 'In Progress', 'High', 'At risk', 'Ben']) {
      expect(within(row).getByText(text)).toBeDefined();
    }
    expect(within(row).getByRole('link', { name: 'Website' }).getAttribute('href')).toBe('/acme/project/SITE/overview');
  });

  it('leaves out a private project the person is not in', () => {
    setup(BEN);
    expect(shown()).toEqual(['Security', 'Triage', 'Website']);
  });

  it('sorts by a column, both ways', async () => {
    const { user } = setup();
    await user.click(screen.getByRole('button', { name: 'Priority' }));
    expect(shown()[0]).toBe('Website');
    expect(screen.getByRole('columnheader', { name: 'Priority' }).getAttribute('aria-sort')).toBe('ascending');
    await user.click(screen.getByRole('button', { name: 'Name' }));
    await user.click(screen.getByRole('button', { name: 'Name' }));
    expect(shown()).toEqual(['Website', 'Triage', 'Security', 'Ops', 'Mobile']);
  });

  it('filters, says when nothing matches and clears', async () => {
    const { user } = setup();
    await user.selectOptions(screen.getByRole('combobox', { name: 'Health' }), 'at_risk');
    expect(shown()).toEqual(['Website']);
    await user.selectOptions(screen.getByRole('combobox', { name: 'Status' }), 'completed');
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.getByRole('status').textContent).toBe('No projects match these filters.');
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(shown()).toHaveLength(5);
    await user.selectOptions(screen.getByRole('combobox', { name: 'Lead' }), BEN);
    expect(shown()).toEqual(['Website']);
  });

  it('shows the archived ones when asked, and an owner unarchives one', async () => {
    const { user, mutate } = setup();
    await user.click(screen.getByRole('checkbox', { name: 'Show archived' }));
    expect(shown()).toContain('Old');
    await user.click(screen.getByRole('button', { name: 'Unarchive Old' }));
    expect(mutate).toHaveBeenCalledWith('project.unarchive', { project_id: OLD });
  });

  it('offers a member no Unarchive', async () => {
    const { user } = setup(BEN);
    await user.click(screen.getByRole('checkbox', { name: 'Show archived' }));
    expect(shown()).toContain('Old');
    expect(screen.queryByRole('button', { name: /Unarchive/ })).toBeNull();
  });
});
