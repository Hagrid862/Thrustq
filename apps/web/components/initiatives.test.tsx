// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { id, rows } from '../lib/local-db/testing';
import { StoreProvider } from '../lib/store/hooks';
import { Query } from '../lib/store/query';
import { ANA, BEN, CAL, OPS, SECURITY, sidebarStore, WEBSITE, WORKSPACE } from '../lib/store/sidebar-fixture';
import type { TableRows } from '../lib/store/tables';
import type { MutationOutcome } from '../lib/sync';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import { findPicker } from '../lib/testing/overlay';
import { setViewportWidth } from '../lib/testing/viewport';
import { toast } from '../lib/toast';
import { InitiativePage } from './initiative-page';
import { InitiativesPage } from './initiatives-page';
import { fakeEngine } from './issue-picker-testing';
import { ProjectInitiatives } from './project-initiatives';
import { TimelinePage } from './timeline-page';

// #709: the initiatives list, an initiative's page and the timeline.

const navigation = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock('next/navigation', () => ({
  usePathname: () => '/acme/initiatives',
  useParams: () => ({ workspace: 'acme' }),
  useRouter: () => navigation,
}));
vi.mock('../lib/toast', () => ({ toast: vi.fn() }));

const at = '2026-12-09T09:00:00.000Z';
const GROW = id('d1');
const LATER = id('d2');

const initiative = (initiativeId: string, name: string, extra = {}) => ({
  id: initiativeId,
  workspace_id: WORKSPACE,
  name,
  description: '',
  icon: null,
  color: null,
  status: 'active' as const,
  owner_id: null,
  creator_id: ANA,
  parent_id: null as string | null,
  target_date: null,
  created_at: at,
  updated_at: at,
  ...extra,
});

const link = (suffix: string, initiativeId: string, projectId: string) => ({
  id: id(suffix),
  workspace_id: WORKSPACE,
  initiative_id: initiativeId,
  project_id: projectId,
  created_at: at,
});

const initiativeRows: TableRows = {
  initiative: [
    initiative(LATER, 'Later', { status: 'planned' }),
    initiative(GROW, 'Grow', { owner_id: BEN, target_date: '2027-03-01' }),
  ],
  initiative_project: [link('e1', GROW, WEBSITE), link('e2', GROW, OPS)],
  initiative_update: [
    {
      id: id('f1'),
      workspace_id: WORKSPACE,
      initiative_id: GROW,
      author_id: BEN,
      health: 'at_risk',
      body: 'Slipping',
      edited_at: null,
      created_at: at,
    },
  ],
  project: [
    { ...rows.project(WEBSITE, 'SITE'), name: 'Website', start_date: '2026-12-01', target_date: '2027-02-01' },
    { ...rows.project(OPS, 'OPS'), name: 'Ops', access: 'private', target_date: '2027-01-15' },
    { ...rows.project(SECURITY, 'SEC'), name: 'Security', access: 'private' },
  ],
  milestone: [
    {
      id: id('a9'),
      workspace_id: WORKSPACE,
      project_id: WEBSITE,
      name: 'Beta',
      description: '',
      target_date: '2027-01-05',
      created_at: at,
      updated_at: at,
    },
  ],
};

/** The store with Ben in another role of the workspace. */
function withRole(role: 'admin' | 'guest') {
  const store = sidebarStore(initiativeRows);
  store.batch((tx) => {
    const query = new Query(store);
    const memberId = query.lookup('workspaceMemberByUser', BEN);
    const member = memberId ? query.row('workspace_member', memberId) : undefined;
    if (!member) throw new Error('fixture');
    tx.putConfirmed('workspace_member', { ...member, role });
  });
  return store;
}

function setup(page: ReactElement, userId = ANA, answer?: MutationOutcome, store = sidebarStore(initiativeRows)) {
  const fake = fakeEngine(answer);
  const user = userEvent.setup();
  render(
    <StoreProvider store={store}>
      <SyncIdentityProvider value={{ userId, workspaceId: WORKSPACE }}>
        <SyncEngineProvider value={fake.engine}>{page}</SyncEngineProvider>
      </SyncIdentityProvider>
    </StoreProvider>,
  );
  return { user, mutate: fake.mutate };
}

/** A property's value: the button that opens its picker, named "Status: Active". */
const property = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name}:`) });

async function pickFrom(user: ReturnType<typeof userEvent.setup>, button: HTMLElement, picker: string, option: RegExp) {
  await user.click(button);
  await user.click(within(await findPicker(picker)).getByRole('option', { name: option }));
}

/** Picks an item of a "…" menu. */
async function menu(user: ReturnType<typeof userEvent.setup>, label: string | RegExp, item: string) {
  await user.click(screen.getByRole('button', { name: label }));
  await user.click(await screen.findByRole('menuitem', { name: item }));
}

beforeEach(() => {
  setViewportWidth(1440);
  // A date leaves out the current year: the day is held, so the texts don't change with the calendar.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-15T12:00:00.000Z'));
});
afterEach(() => {
  vi.useRealTimers();
  cleanup();
  vi.clearAllMocks();
});

describe('InitiativesPage', () => {
  const list = <InitiativesPage workspace="acme" />;
  const row = (name: RegExp) => within(screen.getByRole('row', { name }));

  it('lists the initiatives, active first, with their owner, health and projects', () => {
    setup(list);
    expect(screen.getAllByRole('rowheader').map((cell) => cell.textContent)).toEqual(['Grow', 'Later']);
    for (const text of ['Active', 'Ben', 'At risk', '2', 'Mar 1, 2027']) {
      expect(row(/Grow/).getByText(text)).toBeDefined();
    }
    expect(row(/Grow/).getByRole('link', { name: 'Grow' }).getAttribute('href')).toBe(`/acme/initiative/${GROW}`);
  });

  it('counts only the projects the person can see', () => {
    setup(list, BEN);
    expect(row(/Grow/).getByText('1')).toBeDefined();
  });

  it('creates one and opens it', async () => {
    const { user, mutate } = setup(list, BEN);
    await user.click(screen.getByRole('button', { name: 'New initiative' }));
    const dialog = await screen.findByRole('dialog', { name: 'New initiative' });
    await user.click(within(dialog).getByRole('button', { name: 'Create initiative' }));
    expect(within(dialog).getByText('Enter a name.')).toBeDefined();
    await user.type(within(dialog).getByRole('textbox', { name: 'Name' }), '  Expand ');
    await user.click(within(dialog).getByRole('button', { name: 'Create initiative' }));
    expect(mutate).toHaveBeenCalledWith('initiative.create', {
      id: expect.any(String),
      name: 'Expand',
      status: 'planned',
      owner_id: BEN,
      target_date: null,
    });
    const created = mutate.mock.calls[0]?.[1].id;
    expect(navigation.push).toHaveBeenCalledWith(`/acme/initiative/${String(created)}`);
  });

  it.each(['{Escape}', 'Cancel'])('gives focus back to "New initiative" after %s', async (how) => {
    const { user } = setup(list);
    const opener = screen.getByRole('button', { name: 'New initiative' });
    await user.click(opener);
    const dialog = await screen.findByRole('dialog', { name: 'New initiative' });
    if (how === 'Cancel') await user.click(within(dialog).getByRole('button', { name: how }));
    else await user.keyboard(how);
    await waitFor(() => expect(document.activeElement).toBe(opener));
  });

  it('holds the dialog while the initiative is being created', async () => {
    const { user, mutate } = setup(list);
    mutate.mockResolvedValue({ mutationId: id('f9'), settled: new Promise<MutationOutcome>(() => {}) });
    await user.click(screen.getByRole('button', { name: 'New initiative' }));
    const dialog = await screen.findByRole('dialog', { name: 'New initiative' });
    await user.type(within(dialog).getByRole('textbox', { name: 'Name' }), 'Expand');
    await user.click(within(dialog).getByRole('button', { name: 'Create initiative' }));
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await user.keyboard('{Escape}');
    expect(screen.getByRole('dialog', { name: 'New initiative' })).toBeDefined();
    expect(mutate).toHaveBeenCalledTimes(1);
    expect(navigation.push).not.toHaveBeenCalled();
  });
});

describe('roles (#715)', () => {
  it.each([
    ['the list', <InitiativesPage key="list" workspace="acme" />],
    ['the timeline', <TimelinePage key="timeline" workspace="acme" />],
  ])('a guest gets Not found for %s', (_, page) => {
    setup(page, BEN, undefined, withRole('guest'));
    expect(screen.getByRole('heading', { name: 'Not found' })).toBeDefined();
    expect(screen.queryByRole('button', { name: 'New initiative' })).toBeNull();
  });

  it('lets an admin delete another person’s initiative and update', () => {
    setup(<InitiativePage workspace="acme" initiativeId={LATER} />, BEN, undefined, withRole('admin'));
    expect(screen.getByRole('button', { name: 'Initiative actions' })).toBeDefined();
  });
});

describe('InitiativePage', () => {
  const page = <InitiativePage workspace="acme" initiativeId={GROW} />;
  const projects = () =>
    within(screen.getByRole('list', { name: 'Projects of the initiative' }))
      .getAllByRole('link')
      .map((entry) => entry.textContent);

  it('shows the projects, their timeline and the updates', () => {
    setup(page);
    expect(projects()).toEqual(['Ops', 'Website']);
    const timeline = within(screen.getByRole('region', { name: 'Timeline' }));
    expect(timeline.getByText('Dec 1 – Feb 1, 2027')).toBeDefined();
    expect(timeline.getByText('Target Jan 15, 2027')).toBeDefined();
    expect(timeline.getByText('Milestones: Beta, Jan 5, 2027')).toBeDefined();
    expect(screen.getByText('Slipping')).toBeDefined();
  });

  it('shows nothing of a project the person cannot see', () => {
    setup(page, BEN);
    expect(projects()).toEqual(['Website']);
    expect(screen.queryByText('Ops')).toBeNull();
    expect(screen.queryByRole('option', { name: 'Ops' })).toBeNull();
  });

  it('adds and removes a project', async () => {
    const { user, mutate } = setup(page, BEN);
    await pickFrom(user, screen.getByRole('button', { name: 'Add project' }), 'Add a project', /Security/);
    expect(mutate).toHaveBeenCalledWith('initiative.add_project', { initiative_id: GROW, project_id: SECURITY });
    await menu(user, /^Actions for .*Website/, 'Remove from initiative');
    expect(mutate).toHaveBeenCalledWith('initiative.remove_project', { initiative_id: GROW, project_id: WEBSITE });
  });

  it('changes the properties, one at a time', async () => {
    const { user, mutate } = setup(page);
    await pickFrom(user, property('Status'), 'Change status', /Completed/);
    expect(mutate).toHaveBeenLastCalledWith('initiative.update', { initiative_id: GROW, status: 'completed' });
    await pickFrom(user, property('Owner'), 'Change owner', /Cal/);
    expect(mutate).toHaveBeenLastCalledWith('initiative.update', { initiative_id: GROW, owner_id: CAL });
    const name = screen.getByRole('textbox', { name: 'Name' });
    await user.clear(name);
    await user.type(name, 'Grow more{Enter}');
    expect(mutate).toHaveBeenLastCalledWith('initiative.update', { initiative_id: GROW, name: 'Grow more' });
  });

  it('does not send an empty name', async () => {
    const { user, mutate } = setup(page);
    const name = screen.getByRole('textbox', { name: 'Name' }) as HTMLTextAreaElement;
    await user.clear(name);
    await user.tab();
    expect(mutate).not.toHaveBeenCalled();
    expect(name.value).toBe('Grow');
    // A name that is too long says why it went.
    await user.clear(name);
    await user.type(name, 'x'.repeat(81));
    await user.tab();
    expect(mutate).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith('Enter a name of 80 characters or fewer.');
  });

  it('posts an update', async () => {
    const { user, mutate } = setup(page);
    await user.click(screen.getByRole('button', { name: 'New update' }));
    await user.type(screen.getByRole('textbox', { name: 'Initiative update' }), 'Better');
    await user.click(screen.getByRole('button', { name: 'Post update' }));
    expect(mutate).toHaveBeenCalledWith('initiative_update.create', {
      id: expect.any(String),
      initiative_id: GROW,
      health: 'on_track',
      body: 'Better',
    });
  });

  it('deletes it and goes back to the list', async () => {
    const { user, mutate } = setup(page);
    await menu(user, 'Initiative actions', 'Delete initiative');
    await user.click(await screen.findByRole('button', { name: 'Delete initiative' }));
    expect(mutate).toHaveBeenCalledWith('initiative.delete', { initiative_id: GROW });
    expect(navigation.replace).toHaveBeenCalledWith('/acme/initiatives');
  });

  // BEN owns it, which anyone can make themselves: it gives no right to delete.
  it.each([BEN, CAL])('offers no delete to someone who is not its creator or a workspace owner', (userId) => {
    setup(page, userId);
    expect(screen.queryByRole('button', { name: 'Initiative actions' })).toBeNull();
  });

  it('says when the server refuses', async () => {
    const { user } = setup(page, ANA, { status: 'rejected', code: 'membership_invalid', message: 'no' });
    await pickFrom(user, property('Owner'), 'Change owner', /Cal/);
    expect(toast).toHaveBeenCalledWith('That person is no longer a member of the workspace.');
  });

  it('is Not found for an initiative that is not there', () => {
    setup(<InitiativePage workspace="acme" initiativeId={id('d9')} />);
    expect(screen.queryByRole('heading', { name: 'Projects' })).toBeNull();
    expect(screen.getByRole('heading', { name: 'Not found' })).toBeDefined();
  });
});

describe('ProjectInitiatives', () => {
  const section = (projectId: string, readOnly = false) => (
    <ProjectInitiatives workspace="acme" projectId={projectId} readOnly={readOnly} />
  );

  it('lists the initiatives of the project, takes it out and adds it to another', async () => {
    const { user, mutate } = setup(section(WEBSITE), BEN);
    const list = within(screen.getByRole('list', { name: 'Initiatives of the project' }));
    expect(list.getAllByRole('link').map((entry) => entry.textContent)).toEqual(['Grow']);
    await menu(user, 'Actions for Grow', 'Remove from initiative');
    expect(mutate).toHaveBeenLastCalledWith('initiative.remove_project', { initiative_id: GROW, project_id: WEBSITE });
    const add = screen.getByRole('button', { name: 'Add to initiative' });
    await pickFrom(user, add, 'Add to an initiative', /Later/);
    expect(mutate).toHaveBeenLastCalledWith('initiative.add_project', { initiative_id: LATER, project_id: WEBSITE });
  });

  it('only lists them on an archived project', () => {
    setup(section(WEBSITE, true));
    expect(screen.getByRole('link', { name: 'Grow' })).toBeDefined();
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByRole('combobox')).toBeNull();
  });
});

describe('TimelinePage', () => {
  const page = <TimelinePage workspace="acme" />;
  const headings = () => screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent);
  const names = () =>
    within(screen.getByRole('region', { name: 'Timeline' }))
      .getAllByRole('listitem')
      // The project's name is the row's first link; an unscheduled one has "Set dates" after it.
      .map((item) => within(item).getAllByRole('link')[0]?.textContent);

  it('groups the projects by initiative, then those in none', () => {
    setup(page);
    // Later has no project: no heading. Ana sees every project; Security is in no initiative.
    expect(headings()).toEqual(['GrowTarget Mar 1, 2027', 'No initiative']);
    expect(names()).toEqual(['Ops', 'Website', 'Security']);
    expect(screen.getByText('Unscheduled')).toBeDefined();
    const website = screen.getByRole('link', { name: 'Website' }).closest('li');
    expect(website?.querySelector('[data-mark="bar"]')).not.toBeNull();
    expect(website?.querySelector('[data-mark="milestone"]')).not.toBeNull();
    const ops = screen.getByRole('link', { name: 'Ops' }).closest('li');
    expect(ops?.querySelector('[data-mark="point"]')).not.toBeNull();
  });

  it('leaves out what the person cannot see', () => {
    setup(page, BEN);
    expect(names()).toEqual(['Website', 'Security']);
  });

  it('shows someone in no team no project', () => {
    setup(page, CAL);
    expect(screen.getByRole('status').textContent).toBe('No projects to show.');
    expect(screen.queryByText('Website')).toBeNull();
  });
});

describe('sub-initiatives and following (#810)', () => {
  const nested: TableRows = {
    ...initiativeRows,
    initiative: [
      initiative(LATER, 'Later', { status: 'planned', parent_id: GROW }),
      initiative(GROW, 'Grow', { owner_id: BEN }),
    ],
  };
  const open = (initiativeId: string, userId = ANA) =>
    setup(<InitiativePage workspace="acme" initiativeId={initiativeId} />, userId, undefined, sidebarStore(nested));

  it('lists a sub-initiative under its parent', () => {
    open(GROW);
    const section = within(screen.getByRole('region', { name: 'Sub-initiatives' }));
    expect(section.getByRole('link', { name: 'Later' }).getAttribute('href')).toBe(`/acme/initiative/${LATER}`);
  });

  it('takes a parent, and offers none under itself', async () => {
    const { user, mutate } = open(LATER);
    await pickFrom(user, property('Part of'), 'Change parent initiative', /No parent initiative/);
    expect(mutate).toHaveBeenLastCalledWith('initiative.update', { initiative_id: LATER, parent_id: null });
    cleanup();
    const parent = open(GROW);
    await parent.user.click(property('Part of'));
    const offered = await findPicker('Change parent initiative');
    expect(within(offered).queryByRole('option', { name: /Later/ })).toBeNull();
  });

  it('creates a sub-initiative', async () => {
    const { user, mutate } = open(GROW);
    await user.click(screen.getByRole('button', { name: 'New sub-initiative' }));
    const dialog = await screen.findByRole('dialog', { name: 'New sub-initiative' });
    await user.type(within(dialog).getByRole('textbox', { name: 'Name' }), 'Expand');
    await user.click(within(dialog).getByRole('button', { name: 'Create initiative' }));
    expect(mutate).toHaveBeenCalledWith('initiative.create', expect.objectContaining({ parent_id: GROW }));
  });

  it('lets its owner unsubscribe, and someone else subscribe', async () => {
    const owner = open(GROW, BEN);
    await owner.user.click(screen.getByRole('button', { name: 'Unsubscribe' }));
    expect(owner.mutate).toHaveBeenCalledWith('initiative.unsubscribe', { initiative_id: GROW });
    cleanup();
    const other = open(GROW, CAL);
    await other.user.click(screen.getByRole('button', { name: 'Subscribe' }));
    expect(other.mutate).toHaveBeenCalledWith('initiative.subscribe', { initiative_id: GROW });
  });
});
