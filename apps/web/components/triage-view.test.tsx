// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { SyncRow } from '@thrustq/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { id, rows, TEAM, WEB } from '../lib/local-db/testing';
import { StoreProvider } from '../lib/store/hooks';
import { issueRows } from '../lib/store/issue-fixture';
import { ANA, BEN, OPS } from '../lib/store/sidebar-fixture';
import { Store } from '../lib/store/store';
import type { SyncEngine } from '../lib/sync/engine';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import { setViewportWidth } from '../lib/testing/viewport';
import { fakeEngine } from './issue-picker-testing';
import { TriageView } from './triage-view';

afterEach(cleanup);

const OLD = id('d11');
const URGENT = id('d12');
const SNOOZED = id('d13');

const triaged = (issueId: string, number: number, title: string, extra: Partial<SyncRow<'issue'>> = {}) => ({
  ...rows.issue(issueId, WEB, number),
  title,
  status: 'triage' as const,
  ...extra,
});

function setup(issues: SyncRow<'issue'>[] = queue, userId: string = ANA) {
  const store = new Store();
  const team = (issueRows.team ?? []).map((row) => ({ ...row, triage_enabled: true }));
  store.batch((tx) => {
    tx.replaceConfirmed({ ...issueRows, team, issue: issues });
    tx.setStatus('ready');
  });
  const { engine, mutate } = fakeEngine();
  const user = userEvent.setup();
  render(
    <StoreProvider store={store}>
      <SyncIdentityProvider value={{ userId, workspaceId: rows.workspace().id }}>
        <SyncEngineProvider value={engine as SyncEngine}>
          <TriageView workspace="acme" teamId={TEAM} />
        </SyncEngineProvider>
      </SyncIdentityProvider>
    </StoreProvider>,
  );
  const replaceIssues = (issue: SyncRow<'issue'>[]) =>
    act(() => store.batch((tx) => tx.replaceConfirmed({ ...issueRows, team, issue })));
  return { mutate, user, replaceIssues };
}

const queue = [
  triaged(OLD, 1, 'Old report', { created_at: '2026-01-01T00:00:00.000Z' }),
  triaged(URGENT, 2, 'Site is down', {
    priority: 'urgent',
    sla_started_at: '2026-01-02T00:00:00.000Z',
    sla_breaches_at: '2026-01-02T04:00:00.000Z',
  }),
  triaged(SNOOZED, 3, 'Ask again later', { snoozed_until: '2999-01-01T00:00:00.000Z' }),
];

const titles = () =>
  within(screen.getByRole('list', { name: 'Issues in triage' }))
    .getAllByRole('link')
    .map((link) => link.textContent);
const row = (title: string) => screen.getByRole('link', { name: new RegExp(title) }).closest('li') as HTMLElement;

describe('the triage queue (#708)', () => {
  it('lists what waits, the breached SLA first, without the snoozed until asked', async () => {
    const { user } = setup();
    expect(titles()).toEqual(['WEB-2Site is down', 'WEB-1Old report']);
    expect(row('Site is down').textContent).toContain('SLA breached');
    await user.click(screen.getByRole('switch', { name: 'Show snoozed (1)' }));
    expect(titles()).toEqual(['WEB-2Site is down', 'WEB-1Old report', 'WEB-3Ask again later']);
  });

  it('fills in when the team arrives after the first render, as on a new device', () => {
    const store = new Store();
    store.batch((tx) => tx.setStatus('loading'));
    render(
      <StoreProvider store={store}>
        <SyncIdentityProvider value={{ userId: ANA, workspaceId: rows.workspace().id }}>
          <SyncEngineProvider value={fakeEngine().engine as SyncEngine}>
            <TriageView workspace="acme" teamId={TEAM} />
          </SyncEngineProvider>
        </SyncIdentityProvider>
      </StoreProvider>,
    );
    act(() => {
      store.batch((tx) => {
        tx.replaceConfirmed({ ...issueRows, issue: queue });
        tx.setStatus('ready');
      });
    });
    expect(titles()).toEqual(['WEB-2Site is down', 'WEB-1Old report']);
  });

  it('accepts into the backlog', async () => {
    const { mutate, user } = setup();
    await user.click(within(row('Old report')).getByRole('button', { name: 'Accept' }));
    expect(mutate).toHaveBeenCalledWith('issue.set_status', { issue_id: OLD, status: 'backlog' });
  });

  it('declines with the reason as a comment', async () => {
    const { mutate, user } = setup();
    await user.click(within(row('Old report')).getByRole('button', { name: 'More for WEB-1' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Decline' }));
    const dialog = screen.getByRole('dialog', { name: 'Decline WEB-1?' });
    await user.type(within(dialog).getByRole('textbox', { name: 'Reason (optional)' }), 'Not a bug');
    await user.click(within(dialog).getByRole('button', { name: 'Decline' }));
    await waitFor(() => expect(mutate).toHaveBeenCalledTimes(2));
    expect(mutate.mock.calls).toEqual([
      ['comment.create', { id: expect.any(String), issue_id: OLD, body: 'Not a bug' }],
      ['issue.set_status', { issue_id: OLD, status: 'canceled' }],
    ]);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('acts on the focused row by key, and moves along the rows', async () => {
    const { mutate, user } = setup();
    screen.getByRole('link', { name: /Site is down/ }).focus();
    await user.keyboard('j');
    expect(document.activeElement).toBe(screen.getByRole('link', { name: /Old report/ }));
    await user.keyboard('1');
    expect(mutate).toHaveBeenCalledWith('issue.set_status', { issue_id: OLD, status: 'backlog' });
  });

  it('keeps the keys of a row for what its menu has too', async () => {
    const { user } = setup();
    screen.getByRole('link', { name: /Old report/ }).focus();
    await user.keyboard('3');
    expect(screen.getByRole('dialog', { name: 'Decline WEB-1?' })).toBeDefined();
  });

  it('shows the issue of the current row beside the queue where there is room, with everything to decide it', async () => {
    setViewportWidth(1440);
    const { mutate, user } = setup();
    const beside = () => within(screen.getByRole('region', { name: 'Issue beside the queue' }));
    expect(beside().getByRole('heading', { name: 'Site is down' })).toBeDefined();
    // A click shows it there and stays; the page is behind "Open issue".
    await user.click(screen.getByRole('link', { name: /Old report/ }));
    expect(beside().getByRole('heading', { name: 'Old report' })).toBeDefined();
    expect(beside().getByRole('link', { name: 'Open issue' }).getAttribute('href')).toBe('/acme/issue/WEB-1');
    await user.click(beside().getByRole('button', { name: 'Accept' }));
    expect(mutate).toHaveBeenCalledWith('issue.set_status', { issue_id: OLD, status: 'backlog' });
  });

  it('has no issue beside the queue on a narrow screen', () => {
    setViewportWidth(820);
    setup();
    expect(screen.queryByRole('region', { name: 'Issue beside the queue' })).toBeNull();
  });

  it('leaves out a project the person can’t see, though the copy holds its issue', () => {
    const hidden = { ...triaged(id('d14'), 4, 'zq-private'), project_id: OPS };
    setup([...queue, hidden], BEN);
    expect(titles()).toEqual(['WEB-2Site is down', 'WEB-1Old report']);
    expect(document.body.textContent).not.toContain('zq-private');
  });

  it('is no list any more once the last issue has left, and one again when an issue arrives', async () => {
    const { replaceIssues } = setup(queue.slice(0, 1));
    screen.getByRole('link', { name: /Old report/ }).focus();
    replaceIssues([]);
    expect(screen.getByText('Nothing to triage.')).toBeDefined();
    expect(screen.queryByRole('list', { name: 'Issues in triage' })).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('main')));
    replaceIssues(queue.slice(1, 2));
    expect(titles()).toEqual(['WEB-2Site is down']);
    expect(screen.queryByText('Nothing to triage.')).toBeNull();
  });

  it('says so when nothing waits', () => {
    setup([]);
    expect(screen.getByText('Nothing to triage.')).toBeDefined();
  });
});
