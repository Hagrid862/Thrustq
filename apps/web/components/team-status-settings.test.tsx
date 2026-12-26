// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { rows, TEAM } from '../lib/local-db/testing';
import { QA, statusIdOf, teamStatuses } from '../lib/status/testing';
import { StoreProvider } from '../lib/store/hooks';
import { ISSUE, issueRows } from '../lib/store/issue-fixture';
import { ANA } from '../lib/store/sidebar-fixture';
import { Store } from '../lib/store/store';
import type { MutationOutcome, SyncEngine } from '../lib/sync/engine';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import type { SyncStatus } from '../lib/sync/status';
import { findPicker } from '../lib/testing/overlay';
import { toast } from '../lib/toast';
import { fakeEngine, IDLE, OFFLINE, renderPicker } from './issue-picker-testing';
import { StatusPicker } from './status-picker';
import { TeamStatusSettings } from './team-status-settings';

vi.mock('../lib/toast', () => ({ toast: vi.fn() }));

afterEach(cleanup);

function makeStore() {
  const store = new Store();
  store.batch((tx) => {
    tx.replaceConfirmed({
      ...issueRows,
      issue: [
        { ...rows.issue(ISSUE, issueRows.issue[0]?.project_id as string, 42), status: 'in_review', status_id: QA },
      ],
      team_status: teamStatuses,
    });
    tx.setStatus('ready');
  });
  return store;
}

function setup({ answer, status = IDLE }: { answer?: MutationOutcome; status?: SyncStatus } = {}) {
  const { engine, mutate } = fakeEngine(answer, status);
  const user = userEvent.setup();
  render(
    <StoreProvider store={makeStore()}>
      <SyncIdentityProvider value={{ userId: ANA, workspaceId: rows.workspace().id }}>
        <SyncEngineProvider value={engine as SyncEngine}>
          <TeamStatusSettings teamId={TEAM} />
        </SyncEngineProvider>
      </SyncIdentityProvider>
    </StoreProvider>,
  );
  return { mutate, user };
}

const inReview = () => screen.getByRole('list', { name: 'In Review statuses' });
const button = (name: string) => screen.getByRole('button', { name });

/** Picks an item of a status's "…" menu. */
const act = async (user: ReturnType<typeof userEvent.setup>, status: string, item: string) => {
  await user.click(button(`More for ${status}`));
  await user.click(await screen.findByRole('menuitem', { name: item }));
};

describe('the Statuses section of team settings (#714)', () => {
  it('lists the team’s statuses by category', () => {
    setup();
    expect(within(inReview()).getAllByRole('listitem')).toHaveLength(2);
    expect(inReview().textContent).toBe('In ReviewQA');
  });

  it('adds a status to a category', async () => {
    const { mutate, user } = setup();
    await user.click(button('Add a status to In Progress'));
    const dialog = screen.getByRole('dialog', { name: 'New In Progress status' });
    await user.type(within(dialog).getByRole('textbox', { name: 'Name' }), ' Building {Enter}');
    expect(mutate).toHaveBeenCalledWith('team_status.create', {
      id: expect.any(String),
      team_id: TEAM,
      category: 'in_progress',
      name: 'Building',
      color: null,
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('renames a status, sending only what changed, and keeps the form open when the name is taken', async () => {
    const refused = { status: 'rejected', code: 'status_name_taken', message: 'x' } as unknown as MutationOutcome;
    const { mutate, user } = setup({ answer: refused });
    await act(user, 'QA', 'Edit…');
    const name = screen.getByRole('textbox', { name: 'Name' });
    await user.clear(name);
    await user.type(name, 'Done{Enter}');
    expect(mutate).toHaveBeenCalledWith('team_status.update', { id: QA, name: 'Done' });
    expect(await screen.findByText('The team has a status with this name already.')).toBeDefined();
    expect(screen.getByRole('dialog', { name: 'Edit status' })).toBeDefined();
  });

  it('moves a status within its category', async () => {
    const { mutate, user } = setup();
    await act(user, 'QA', 'Move up');
    expect(mutate).toHaveBeenCalledWith('team_status.reorder', {
      team_id: TEAM,
      category: 'in_review',
      ids: [QA, statusIdOf('in_review')],
    });
    await waitFor(() => expect(toast).toHaveBeenCalledWith('QA moved up'));
    // The last of its category can't go down.
    await act(user, 'QA', 'Move down');
    expect(mutate).toHaveBeenCalledTimes(1);
  });

  it('deletes a status after saying where its issues go', async () => {
    const { mutate, user } = setup();
    await act(user, 'QA', 'Delete…');
    const dialog = screen.getByRole('alertdialog', { name: 'Delete QA?' });
    expect(dialog.textContent).toContain('1 issue will move. They go to In Review.');
    await user.click(within(dialog).getByRole('button', { name: 'Delete QA' }));
    expect(mutate).toHaveBeenCalledWith('team_status.delete', { id: QA, move_to_id: statusIdOf('in_review') });
  });

  it('keeps the only status of a category', async () => {
    const { user } = setup();
    await act(user, 'Todo', 'Delete…');
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('sends nothing while offline', async () => {
    const { mutate, user } = setup({ status: OFFLINE });
    await act(user, 'QA', 'Move up');
    await user.keyboard('{Escape}');
    await act(user, 'QA', 'Edit…');
    await user.keyboard('{Escape}');
    await user.click(button('Add a status to Todo'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(mutate).not.toHaveBeenCalled();
  });
});

describe('the status picker with a team’s statuses (#714)', () => {
  it('offers them, checks the current one and names the picked one by id', async () => {
    const { engine, mutate } = fakeEngine();
    const { user } = renderPicker(
      (issueId) => <StatusPicker issueId={issueId} trigger={<button type="button">S</button>} />,
      {
        store: makeStore(),
        engine,
      },
    );
    await user.click(button('S'));
    const picker = await findPicker('Change status');
    // Not Triage or Duplicate: nobody picks those (#708).
    const pickable = teamStatuses.filter((status) => status.category !== 'triage' && status.category !== 'duplicate');
    expect(within(picker).getAllByRole('option')).toHaveLength(pickable.length);
    await user.click(within(picker).getByRole('option', { name: /In Review/ }));
    expect(mutate.mock.calls[0]?.slice(0, 2)).toEqual([
      'issue.set_status',
      { issue_id: ISSUE, status: 'in_review', status_id: statusIdOf('in_review') },
    ]);
  });
});
