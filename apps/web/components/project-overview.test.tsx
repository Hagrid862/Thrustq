// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { SyncRow } from '@thrustq/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { id, rows } from '../lib/local-db/testing';
import { StoreProvider } from '../lib/store/hooks';
import { ANA, BEN, OLD, sidebarRows, sidebarStore, WEBSITE, WORKSPACE } from '../lib/store/sidebar-fixture';
import type { TableRows } from '../lib/store/tables';
import type { MutationOutcome } from '../lib/sync';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import { setViewportWidth } from '../lib/testing/viewport';
import { toast } from '../lib/toast';
import { fakeEngine, IDLE, OFFLINE } from './issue-picker-testing';
import { ProjectOverview } from './project-overview';

// #696: a project's overview, `/{workspace}/project/SITE/overview`.

vi.mock('next/navigation', () => ({
  usePathname: () => '/acme/project/SITE/overview',
  useParams: () => ({ workspace: 'acme' }),
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock('../lib/toast', () => ({ toast: vi.fn() }));

const at = '2026-12-08T09:00:00.000Z';
const ALPHA = id('f1');
const ALPHAS_UPDATE = id('f2');
const BENS_UPDATE = id('f3');

const milestone: SyncRow<'milestone'> = {
  id: ALPHA,
  workspace_id: WORKSPACE,
  project_id: WEBSITE,
  name: 'Alpha',
  description: '',
  target_date: '2026-12-31',
  created_at: at,
  updated_at: at,
};

const update = (updateId: string, author: string, body: string, createdAt: string): SyncRow<'project_update'> => ({
  id: updateId,
  workspace_id: WORKSPACE,
  project_id: WEBSITE,
  author_id: author,
  health: author === BEN ? 'at_risk' : 'on_track',
  body,
  edited_at: null,
  created_at: createdAt,
});

const BENS_COMMENT = id('f4');
const comment = {
  id: BENS_COMMENT,
  workspace_id: WORKSPACE,
  project_id: WEBSITE,
  project_update_id: ALPHAS_UPDATE,
  author_id: BEN,
  body: 'Well done',
  edited_at: null,
  created_at: at,
};

const extra: TableRows = {
  milestone: [milestone],
  project_update_comment: [comment],
  project_update_reaction: [
    {
      id: id('f5'),
      workspace_id: WORKSPACE,
      project_id: WEBSITE,
      project_update_id: ALPHAS_UPDATE,
      comment_id: null,
      user_id: BEN,
      emoji: '🎉',
      created_at: at,
    },
  ],
  project_update: [
    update(ALPHAS_UPDATE, ANA, 'Kick off done', '2026-12-09T09:00:00.000Z'),
    update(BENS_UPDATE, BEN, 'Waiting on design', '2026-12-10T09:00:00.000Z'),
  ],
  issue: [
    { ...rows.issue(id('d1'), WEBSITE, 1), milestone_id: ALPHA, status: 'done' },
    { ...rows.issue(id('d2'), WEBSITE, 2), milestone_id: ALPHA },
    { ...rows.issue(id('d3'), WEBSITE, 3), milestone_id: ALPHA, status: 'canceled' },
  ],
};

const rejected = (code: string) => ({ status: 'rejected', code, message: code }) as unknown as MutationOutcome;

function setup({
  userId = ANA,
  prefix = 'SITE',
  store = sidebarStore(extra),
  answer = { status: 'applied', result: {} } as MutationOutcome,
  status = IDLE,
} = {}) {
  const fake = fakeEngine(answer, status);
  const user = userEvent.setup();
  render(
    <StoreProvider store={store}>
      <SyncIdentityProvider value={{ userId, workspaceId: WORKSPACE }}>
        <SyncEngineProvider value={fake.engine}>
          <ProjectOverview workspace="acme" prefix={prefix} />
        </SyncEngineProvider>
      </SyncIdentityProvider>
    </StoreProvider>,
  );
  return { user, store, mutate: fake.mutate };
}

const combobox = (name: string) => screen.getByRole<HTMLButtonElement>('combobox', { name });

/** Opens one of the property selects and picks an option. */
async function choose(user: ReturnType<typeof userEvent.setup>, select: string, option: string) {
  await user.click(combobox(select));
  await user.click(await screen.findByRole('option', { name: option }));
}

/** Opens the "⋯" of a row and picks an item. */
async function pickAction(user: ReturnType<typeof userEvent.setup>, menu: string, item: string) {
  await user.click(screen.getByRole('button', { name: menu }));
  await user.click(await screen.findByRole('menuitem', { name: item }));
}

describe('ProjectOverview', () => {
  beforeEach(() => setViewportWidth(1440));
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('shows the health of the newest update, the milestones with their progress and the updates', async () => {
    const { user } = setup();
    expect(screen.getByRole('link', { name: 'Overview' }).getAttribute('aria-current')).toBe('page');
    const milestones = screen.getByRole('list', { name: 'Milestones' });
    expect(within(milestones).getByText('Alpha')).toBeDefined();
    // The canceled issue counts in neither number.
    expect(within(milestones).getByText('1 of 2 done (50%)')).toBeDefined();
    // The updates themselves: each may hold a list of comments (#775).
    const updates = () =>
      [...screen.getByRole('list', { name: 'Project updates' }).children].map((entry) => entry.textContent);
    // The latest one, until the others are asked for.
    expect(updates()).toEqual([expect.stringContaining('Waiting on design')]);
    await user.click(screen.getByRole('button', { name: 'Show 1 earlier update' }));
    expect(updates()).toEqual([expect.stringContaining('Waiting on design'), expect.stringContaining('Kick off done')]);
    expect(screen.getAllByText('At risk').length).toBeGreaterThan(1);
  });

  it('is Not found for a project the person can’t see', () => {
    setup({ prefix: 'OPS', userId: BEN });
    expect(screen.queryByRole('heading', { name: 'Properties' })).toBeNull();
    expect(screen.queryByRole('combobox')).toBeNull();
  });

  it('sends a changed property, offering as lead only who can see the project', async () => {
    const { user, mutate } = setup();
    await choose(user, 'Status', 'In Progress');
    expect(mutate).toHaveBeenLastCalledWith('project.set_overview', { project_id: WEBSITE, status: 'in_progress' });
    // The row has not come back with the pull yet: the choice stays on screen.
    expect(combobox('Status').textContent).toBe('In Progress');
    await user.click(combobox('Lead'));
    await screen.findByRole('option', { name: 'Ben' });
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['No lead', 'Ana', 'Ben']);
    await user.click(screen.getByRole('option', { name: 'Ben' }));
    expect(mutate).toHaveBeenLastCalledWith('project.set_overview', { project_id: WEBSITE, lead_id: BEN });
    await choose(user, 'Priority', 'High');
    await choose(user, 'Icon', 'Rocket');
    await choose(user, 'Color', 'Blue');
    expect(mutate.mock.calls.slice(-3).map(([, args]) => args)).toEqual([
      { project_id: WEBSITE, priority: 'high' },
      { project_id: WEBSITE, icon: 'rocket' },
      { project_id: WEBSITE, color: 'blue' },
    ]);
  });

  it('puts the value back and says why when the server refuses it', async () => {
    const { user } = setup({ answer: rejected('assignee_no_access') });
    await choose(user, 'Lead', 'Ben');
    await waitFor(() => expect(toast).toHaveBeenCalledWith('That person can’t see this project.'));
    expect(combobox('Lead').textContent).toBe('No lead');
  });

  it('sends a typed date when it is confirmed or left, only with a whole year, and clears it with null', async () => {
    const { user, mutate } = setup();
    const target = screen.getByLabelText<HTMLInputElement>('Target date');
    await user.type(target, 'December 31, 2026');
    expect(mutate).not.toHaveBeenCalled();
    await user.keyboard('{Enter}');
    expect(mutate).toHaveBeenCalledTimes(1);
    expect(mutate).toHaveBeenLastCalledWith('project.set_overview', { project_id: WEBSITE, target_date: '2026-12-31' });

    await user.clear(target);
    await user.type(target, 'soon{Enter}');
    expect(toast).toHaveBeenCalledWith('Type the target date like "March 31, 2027".');
    expect(target.value).toBe('December 31, 2026');
    expect(mutate).toHaveBeenCalledTimes(1);

    await user.clear(target);
    await user.type(target, 'January 5, 2027');
    await user.tab();
    expect(mutate).toHaveBeenLastCalledWith('project.set_overview', { project_id: WEBSITE, target_date: '2027-01-05' });
    await user.clear(target);
    await user.tab();
    expect(mutate).toHaveBeenLastCalledWith('project.set_overview', { project_id: WEBSITE, target_date: null });
  });

  it('adds a milestone with a typed date, and asks again for text that is no date', async () => {
    const { user, mutate } = setup();
    await user.click(screen.getByRole('button', { name: 'New milestone' }));
    await user.type(screen.getByRole('textbox', { name: 'Milestone name' }), 'Beta');
    const date = screen.getByLabelText('Milestone target date');
    await user.type(date, 'soon');
    await user.click(screen.getByRole('button', { name: 'Add milestone' }));
    expect(screen.getByText('Type the target date like "March 31, 2027".')).toBeDefined();
    expect(mutate).not.toHaveBeenCalled();
    await user.clear(date);
    await user.type(date, 'March 31, 2027');
    await user.click(screen.getByRole('button', { name: 'Add milestone' }));
    expect(mutate).toHaveBeenLastCalledWith(
      'milestone.create',
      expect.objectContaining({ name: 'Beta', target_date: '2027-03-31' }),
    );
  });

  it('does not send a description nobody changed', async () => {
    const { user, mutate } = setup();
    await user.click(screen.getByRole('button', { name: 'Edit description' }));
    await user.click(screen.getByRole('button', { name: 'Save description' }));
    expect(screen.queryByRole('textbox', { name: 'Description' })).toBeNull();
    expect(mutate).not.toHaveBeenCalled();
  });

  it('takes the focus into the description on Edit, and gives it back on Cancel', async () => {
    const { user } = setup();
    await user.click(screen.getByRole('button', { name: 'Edit description' }));
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Description' }));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Edit description' }));
  });

  it('leaves the focus where the person went while the description was being saved', async () => {
    const { user, mutate } = setup();
    let answer = () => {};
    const settled = new Promise<MutationOutcome>((resolve) => {
      answer = () => resolve({ status: 'applied', result: {} } as MutationOutcome);
    });
    mutate.mockResolvedValueOnce({ mutationId: id('f9'), settled });
    await user.click(screen.getByRole('button', { name: 'Edit description' }));
    await user.keyboard('Ship it');
    await user.click(screen.getByRole('button', { name: 'Save description' }));
    const elsewhere = screen.getByLabelText('Start date');
    await user.click(elsewhere);
    await act(async () => answer());
    expect(screen.queryByRole('textbox', { name: 'Description' })).toBeNull();
    expect(document.activeElement).toBe(elsewhere);
  });

  it('edits the description behind Edit, and keeps the saved text until the pull brings it', async () => {
    const { user, mutate } = setup();
    expect(screen.getByText('No description.')).toBeDefined();
    await user.click(screen.getByRole('button', { name: 'Edit description' }));
    await user.type(screen.getByRole('textbox', { name: 'Description' }), 'The public site');
    await user.click(screen.getByRole('button', { name: 'Save description' }));
    expect(mutate).toHaveBeenCalledWith('project.set_overview', {
      project_id: WEBSITE,
      description: 'The public site',
    });
    await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Description' })).toBeNull());
    expect(screen.getByText('The public site')).toBeDefined();
  });

  it('adds, renames and deletes a milestone', async () => {
    const { user, mutate } = setup();
    await user.click(screen.getByRole('button', { name: 'New milestone' }));
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Milestone name' }));
    await user.click(screen.getByRole('button', { name: 'Add milestone' }));
    expect(screen.getByRole('alert').textContent).toContain('Enter a name');
    expect(mutate).not.toHaveBeenCalled();
    await user.type(screen.getByRole('textbox', { name: 'Milestone name' }), 'Beta');
    await user.click(screen.getByRole('button', { name: 'Add milestone' }));
    expect(mutate).toHaveBeenLastCalledWith(
      'milestone.create',
      expect.objectContaining({ project_id: WEBSITE, name: 'Beta', target_date: null }),
    );
    await waitFor(() =>
      expect((screen.getByRole('textbox', { name: 'Milestone name' }) as HTMLInputElement).value).toBe(''),
    );
    await user.keyboard('{Escape}');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'New milestone' }));

    await pickAction(user, 'Actions for Alpha', 'Edit milestone');
    const name = await screen.findByDisplayValue<HTMLInputElement>('Alpha');
    await user.clear(name);
    await user.type(name, 'Alpha 2');
    await user.click(screen.getByRole('button', { name: 'Save milestone' }));
    expect(mutate).toHaveBeenLastCalledWith('milestone.update', {
      milestone_id: ALPHA,
      name: 'Alpha 2',
    });

    await screen.findByRole('button', { name: 'Actions for Alpha' });
    await pickAction(user, 'Actions for Alpha', 'Delete milestone');
    await user.click(await screen.findByRole('button', { name: 'Delete milestone' }));
    expect(mutate).toHaveBeenLastCalledWith('milestone.delete', { milestone_id: ALPHA });
  });

  it('posts an update with its health, and lets its author edit it', async () => {
    const { user, mutate } = setup();
    expect(screen.queryByRole('textbox', { name: 'Project update' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'New update' }));
    await user.click(screen.getByRole('radio', { name: 'Off track' }));
    await user.type(screen.getByRole('textbox', { name: 'Project update' }), 'Blocked');
    await user.click(screen.getByRole('button', { name: 'Post update' }));
    expect(mutate).toHaveBeenLastCalledWith(
      'project_update.create',
      expect.objectContaining({ project_id: WEBSITE, health: 'off_track', body: 'Blocked' }),
    );
    // Ana's own update can be edited; Ben's only deleted, because she is an owner.
    await user.click(screen.getByRole('button', { name: 'Actions for the update by Ben' }));
    expect((await screen.findAllByRole('menuitem')).map((item) => item.textContent)).toEqual(['Delete update']);
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'Show 1 earlier update' }));
    await pickAction(user, 'Actions for the update by Ana', 'Edit update');
    const boxes = screen.getAllByRole('textbox', { name: 'Project update' });
    await user.type(boxes[boxes.length - 1] as HTMLElement, ' and agreed');
    await user.click(screen.getByRole('button', { name: 'Save update' }));
    expect(mutate).toHaveBeenLastCalledWith('project_update.edit', {
      project_update_id: ALPHAS_UPDATE,
      health: 'on_track',
      body: 'Kick off done and agreed',
    });
  });

  it('saves a milestone’s description from its edit form', async () => {
    const { user, mutate } = setup();
    await pickAction(user, 'Actions for Alpha', 'Edit milestone');
    await user.type(screen.getByRole('textbox', { name: 'Milestone description' }), 'First users');
    await user.click(screen.getByRole('button', { name: 'Save milestone' }));
    expect(mutate).toHaveBeenLastCalledWith('milestone.update', { milestone_id: ALPHA, description: 'First users' });
  });

  it('comments on an update, reacts to it and deletes a comment (#775)', async () => {
    const { user, mutate } = setup();
    await user.click(screen.getByRole('button', { name: 'Show 1 earlier update' }));
    await user.click(screen.getByRole('button', { name: /^🎉 1:/ }));
    expect(mutate).toHaveBeenLastCalledWith(
      'project_update_reaction.add',
      expect.objectContaining({ project_update_id: ALPHAS_UPDATE, emoji: '🎉' }),
    );

    const comments = screen.getByRole('list', { name: 'Comments on the update by Ana' });
    expect(within(comments).getByText('Well done')).toBeDefined();
    // Ben wrote it: Ana, an owner, deletes it but can't edit it.
    await user.click(within(comments).getByRole('button', { name: 'Actions for the comment by Ben' }));
    expect((await screen.findAllByRole('menuitem')).map((item) => item.textContent)).toEqual(['Delete comment']);
    await user.click(screen.getByRole('menuitem', { name: 'Delete comment' }));
    await user.click(await screen.findByRole('button', { name: 'Delete comment' }));
    expect(mutate).toHaveBeenLastCalledWith('project_update_comment.delete', { comment_id: BENS_COMMENT });

    await user.click(await screen.findByRole('button', { name: 'Comment on the update by Ben' }));
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Comment' }));
    await user.keyboard('On it');
    await user.click(screen.getByRole('button', { name: 'Post comment' }));
    expect(mutate).toHaveBeenLastCalledWith(
      'project_update_comment.create',
      expect.objectContaining({ project_update_id: BENS_UPDATE, body: 'On it' }),
    );
    await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Comment' })).toBeNull());
  });

  it('offers a member no way to change or delete another’s update', async () => {
    const { user } = setup({ userId: BEN });
    await user.click(screen.getByRole('button', { name: 'Show 1 earlier update' }));
    expect(screen.getByRole('button', { name: 'Actions for the update by Ben' })).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Actions for the update by Ana' })).toBeNull();
  });

  it('is read-only while the project is archived; an owner unarchives it', async () => {
    const { user, mutate } = setup({ prefix: 'OLD' });
    expect(screen.getByText('This project is archived. It is read-only.')).toBeDefined();
    expect(combobox('Status').disabled).toBe(true);
    expect(screen.queryByRole('button', { name: 'New milestone' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'New update' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Actions for Alpha' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Edit description' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Unarchive' }));
    expect(mutate).toHaveBeenCalledWith('project.unarchive', { project_id: OLD });
  });

  it('offers no Unarchive to a member', () => {
    const store = sidebarStore({
      project: sidebarRows.project.map((row) => (row.id === WEBSITE ? { ...row, archived_at: at } : row)),
    });
    setup({ store, userId: BEN });
    expect(screen.queryByRole('button', { name: 'Unarchive' })).toBeNull();
  });

  it('can’t be changed without a connection', () => {
    setup({ status: OFFLINE });
    expect(combobox('Status').disabled).toBe(true);
    expect(screen.getByRole('button', { name: 'New milestone' }).getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByRole('button', { name: 'New update' }).getAttribute('aria-disabled')).toBe('true');
  });

  it('follows the pull: a new health and a deleted milestone', () => {
    const { store } = setup();
    act(() => {
      store.batch((tx) =>
        tx.replaceConfirmed({ ...sidebarRows, project_update: [update(BENS_UPDATE, ANA, 'Fine', at)] }),
      );
    });
    expect(screen.getByText('No milestones.')).toBeDefined();
    expect(screen.getAllByText('On track').length).toBeGreaterThan(0);
  });
});
