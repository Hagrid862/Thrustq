// @vitest-environment jsdom
/**
 * #702 outside the lists: the scale in team settings, the Estimate row of an issue and the chip of the create form.
 */
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { EstimateScale } from '@thrustq/shared';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resetAnnouncements } from '../lib/announce';
import { emptyDraft } from '../lib/issue/create-issue';
import { id, WEB } from '../lib/local-db/testing';
import { StoreProvider } from '../lib/store/hooks';
import { ISSUE, issueRows } from '../lib/store/issue-fixture';
import { ANA, TEAM } from '../lib/store/sidebar-fixture';
import { Store } from '../lib/store/store';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import { findPicker } from '../lib/testing/overlay';
import { clearToasts, getToasts } from '../lib/toast';
import { BulkEstimatePicker } from './bulk-pickers';
import { CreateIssueDialog } from './create-issue-dialog';
import { fakeEngine, OFFLINE } from './issue-picker-testing';
import { IssueView } from './issue-view';
import { TeamEstimateSettings } from './team-estimate-settings';

vi.mock('next/navigation', () => ({ useParams: () => ({ workspace: 'acme' }), useRouter: () => ({ push: vi.fn() }) }));

function store(scale: EstimateScale, estimate: number | null = null): Store {
  const data = new Store();
  data.batch((tx) => {
    tx.replaceConfirmed({
      ...issueRows,
      team: issueRows.team.map((team) => ({ ...team, estimate_scale: scale })),
      issue: issueRows.issue.map((issue) => (issue.id === ISSUE ? { ...issue, estimate } : issue)),
    });
    tx.setStatus('ready');
  });
  return data;
}

function setup(data: Store, node: ReactNode, fake = fakeEngine({ status: 'applied', result: { number: 43 } })) {
  const user = userEvent.setup();
  render(
    <StoreProvider store={data}>
      <SyncIdentityProvider value={{ userId: ANA, workspaceId: id('1') }}>
        <SyncEngineProvider value={fake.engine}>{node}</SyncEngineProvider>
      </SyncIdentityProvider>
    </StoreProvider>,
  );
  return { user, mutate: fake.mutate };
}

/** Waits for the picker, then types into its search field and takes the match. */
async function pick(user: ReturnType<typeof userEvent.setup>, picker: string, typed: string) {
  await findPicker(picker);
  await waitFor(() => expect(document.activeElement?.getAttribute('role')).toBe('combobox'));
  await user.keyboard(`${typed}{Enter}`);
}

afterEach(() => {
  cleanup();
  clearToasts();
  resetAnnouncements();
  window.localStorage.clear();
});

describe('team settings: the estimate scale', () => {
  const settings = <TeamEstimateSettings teamId={TEAM} />;

  it('sends the chosen scale and shows it at once', async () => {
    const { user, mutate } = setup(store('none'), settings);
    await user.click(screen.getByRole('button', { name: 'Estimate scale: No estimates' }));
    await pick(user, 'Estimate scale', 'fibonacci');
    expect(mutate).toHaveBeenCalledWith('team.set_estimate_scale', { team_id: TEAM, scale: 'fibonacci' });
    expect(await screen.findByRole('button', { name: 'Estimate scale: Fibonacci' })).toBeTruthy();
  });

  it('says why a change was refused', async () => {
    const refused = fakeEngine({ status: 'rejected', code: 'forbidden', message: 'no' });
    const { user } = setup(store('linear'), settings, refused);
    await user.click(screen.getByRole('button', { name: 'Estimate scale: Linear' }));
    await pick(user, 'Estimate scale', 't-shirt');
    expect((await screen.findByRole('alert')).textContent).toBe('Only owners and admins can change estimates.');
    expect(screen.getByRole('button', { name: 'Estimate scale: Linear' })).toBeTruthy();
  });

  it('needs a connection', () => {
    const offline = fakeEngine({ status: 'applied', result: {} }, OFFLINE);
    setup(store('linear'), settings, offline);
    const trigger = screen.getByRole('button', { name: 'Estimate scale: Linear' });
    expect(trigger.getAttribute('aria-disabled')).toBe('true');
  });
});

describe('the Estimate row of an issue', () => {
  const view = <IssueView workspace="acme" issueRef="WEB-42" />;
  const row = () => screen.queryByRole('button', { name: /^Estimate:/ });

  it('is there only for a team that estimates', () => {
    setup(store('none', 3), view);
    expect(row()).toBeNull();
    cleanup();
    setup(store('fibonacci'), view);
    expect(row()?.getAttribute('aria-label')).toBe('Estimate: No estimate');
  });

  it('keeps a value the scale no longer has, as its number', () => {
    setup(store('tshirt', 4), view);
    expect(row()?.getAttribute('aria-label')).toBe('Estimate: 4 points');
  });

  it('takes "s" and "m" as sizes, not as letters of "No estimate"', async () => {
    const { user, mutate } = setup(store('tshirt', 5), view);
    await user.click(row() as HTMLElement);
    await pick(user, 'Set estimate', 's');
    expect(mutate).toHaveBeenCalledWith('issue.set_estimate', { issue_id: ISSUE, estimate: 2 });
  });

  it('sets an estimate from the keyboard', async () => {
    const { user, mutate } = setup(store('tshirt'), view);
    (row() as HTMLElement).focus();
    await user.keyboard('{Enter}');
    await pick(user, 'Set estimate', 'M');
    expect(mutate).toHaveBeenCalledWith('issue.set_estimate', { issue_id: ISSUE, estimate: 3 });
  });
});

describe('the estimate of a new issue', () => {
  const dialogFor = <CreateIssueDialog open onOpenChange={() => {}} initial={emptyDraft(WEB)} onOpenIssue={() => {}} />;
  const dialog = () => screen.getByRole('dialog', { name: 'Create issue' });
  const chip = (name: RegExp | string) => within(dialog()).getByRole('button', { name });

  async function titled(user: ReturnType<typeof userEvent.setup>) {
    await user.type(screen.getByRole('textbox', { name: 'Issue title' }), 'Plan');
    await user.click(chip(/^Add details/));
  }

  it('goes with the issue', async () => {
    const { user, mutate } = setup(store('fibonacci'), dialogFor);
    await titled(user);
    await user.click(chip('Estimate: none'));
    await pick(user, 'Set estimate', '5');
    expect(chip('Estimate: 5 points')).toBeTruthy();
    await user.click(chip(/^Create issue/));
    await waitFor(() =>
      expect(mutate).toHaveBeenCalledWith('issue.create', expect.objectContaining({ title: 'Plan', estimate: 5 })),
    );
  });

  it('is not offered, or sent, without a scale', async () => {
    const { user, mutate } = setup(store('none'), dialogFor);
    await titled(user);
    expect(within(dialog()).queryByRole('button', { name: /^Estimate/ })).toBeNull();
    await user.click(chip(/^Create issue/));
    await waitFor(() => expect(mutate).toHaveBeenCalled());
    expect(mutate.mock.calls[0]?.[1]).not.toHaveProperty('estimate');
  });

  it('says that an estimate the scale stopped having is taken off, before anything is sent', async () => {
    const data = store('fibonacci');
    const { user, mutate } = setup(data, dialogFor);
    await titled(user);
    await user.click(chip('Estimate: none'));
    await pick(user, 'Set estimate', '5');
    const [team] = data.rows('team').filter((row) => row.id === TEAM);
    if (!team) throw new Error('no team');
    act(() => data.batch((tx) => tx.putConfirmed('team', { ...team, estimate_scale: 'exponential' })));
    await user.click(chip(/^Create issue/));
    expect(within(dialog()).getByText(/The estimate was removed/)).toBeTruthy();
    expect(mutate).not.toHaveBeenCalled();
    await user.click(chip(/^Create issue/));
    await waitFor(() => expect(mutate).toHaveBeenCalledTimes(1));
    expect(mutate.mock.calls[0]?.[1]).not.toHaveProperty('estimate');
  });
});

describe('the estimate of marked issues', () => {
  it('opens nothing and says why when their teams differ, so no estimate is cleared', async () => {
    const data = store('fibonacci', 3);
    const team = data.row('team', TEAM);
    const project = data.row('project', WEB);
    const issue = data.row('issue', ISSUE);
    if (!team || !project || !issue) throw new Error('no fixture rows');
    data.batch((tx) => {
      tx.putConfirmed('team', { ...team, id: id('901'), estimate_scale: 'tshirt' });
      tx.putConfirmed('project', { ...project, id: id('902'), team_id: id('901') });
      tx.putConfirmed('issue', { ...issue, id: id('903'), project_id: id('902'), estimate: 5 });
    });
    const onOpenChange = vi.fn();
    const { mutate } = setup(
      data,
      <BulkEstimatePicker
        issueIds={[ISSUE, id('903')]}
        open
        onOpenChange={onOpenChange}
        trigger={<button type="button">Estimate</button>}
      />,
    );
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(getToasts().map((entry) => entry.text)).toContain('The marked issues don’t share an estimate scale.');
    expect(mutate).not.toHaveBeenCalled();
  });
});
