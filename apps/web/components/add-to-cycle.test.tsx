// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TEAM } from '../lib/local-db/testing';
import { CURRENT, cyclePagesRows, cyclePagesStore, NOW, UPCOMING } from '../lib/store/cycle-pages-fixture';
import { KEYS, LOGIN } from '../lib/store/list-fixture';
import { Query, selectCycleCandidates } from '../lib/store/query';
import { ANA, BEN } from '../lib/store/sidebar-fixture';
import { setViewportWidth } from '../lib/testing/viewport';
import { CycleView } from './cycle-view';
import { fakeEngine, ListProviders } from './list-view-testing';

// "Add issues" of a cycle page: the team's open issues that are not in the cycle, several put in it at once.

vi.mock('./create-issue-provider', () => ({ useCreateIssue: () => ({ open: vi.fn() }) }));
vi.mock('next/navigation', async () => (await import('../lib/testing/search-params')).navigationMock());

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
  window.history.replaceState(null, '', '/acme/team/cycle');
  window.localStorage.clear();
  setViewportWidth(1440);
});
afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

function open(number: number, overrides = {}) {
  const mutateMany = vi.fn(async (requests: unknown[]) =>
    requests.map((_, index) => ({ mutationId: `m${index}`, settled: Promise.resolve({ status: 'applied' }) })),
  );
  render(
    <ListProviders
      store={cyclePagesStore(overrides)}
      userId={BEN}
      engine={{ ...fakeEngine(), mutateMany } as ReturnType<typeof fakeEngine>}
    >
      <CycleView workspace="acme" teamId={TEAM} number={number} />
    </ListProviders>,
  );
  return { user: userEvent.setup(), mutateMany };
}

const rows = (dialog: HTMLElement) =>
  within(within(dialog).getByRole('list', { name: 'Issues to add' })).queryAllByRole('listitem');

describe('selectCycleCandidates', () => {
  const titles = (cycleId: string, viewerId: string) =>
    selectCycleCandidates(new Query(cyclePagesStore()), cycleId, viewerId).map(({ issue }) => issue.title);

  it('offers the open issues of the team that are not in the cycle and that the person can see', () => {
    expect(titles(CURRENT, BEN)).not.toContain('Fix the login');
    expect(titles(UPCOMING, BEN)).toContain('Fix the login');
    // Done, canceled and the private project Ben is not in are never offered to Ben.
    expect(titles(UPCOMING, BEN)).not.toContain('Restore the backup');
    expect(titles(UPCOMING, BEN)).not.toContain('Wind it down');
    expect(titles(UPCOMING, ANA)).not.toContain('Restore the backup');
  });

  it('puts the issues in no cycle first', () => {
    const found = selectCycleCandidates(new Query(cyclePagesStore()), UPCOMING, BEN);
    const inCycle = found.map(({ issue }) => issue.cycle_id !== null);
    expect(inCycle).toEqual([...inCycle].sort((a, b) => Number(a) - Number(b)));
  });
});

describe('Add issues', () => {
  it('puts the picked issues in the cycle in one step', async () => {
    const { user, mutateMany } = open(3);
    await user.click(within(screen.getByRole('main')).getByRole('button', { name: 'Add issues' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add issues to Cycle 3' });
    const submit = within(dialog).getByRole('button', { name: 'Add issues' });
    expect(submit.getAttribute('aria-disabled')).toBe('true');

    await user.click(within(dialog).getByRole('checkbox', { name: /Fix the login/ }));
    await user.click(within(dialog).getByRole('checkbox', { name: /Rotate keys/ }));
    expect(within(dialog).getByText('2 selected')).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Add 2 issues' }));

    expect(mutateMany).toHaveBeenCalledWith(
      expect.arrayContaining([
        { name: 'issue.set_cycle', args: { issue_id: LOGIN, cycle_id: UPCOMING } },
        { name: 'issue.set_cycle', args: { issue_id: KEYS, cycle_id: UPCOMING } },
      ]),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('narrows by title and ID, keeping what was picked, and Enter adds nothing', async () => {
    const { user, mutateMany } = open(3);
    await user.click(screen.getByRole('button', { name: 'Add issues to cycle' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('checkbox', { name: /Fix the login/ }));

    await user.type(within(dialog).getByRole('searchbox', { name: 'Find an issue' }), 'sec-1{Enter}');
    await waitFor(() => expect(rows(dialog)).toHaveLength(1));
    expect(within(dialog).getByRole('checkbox', { name: /Rotate keys/ })).toBeTruthy();
    expect(within(dialog).getByText('1 selected')).toBeTruthy();
    expect(mutateMany).not.toHaveBeenCalled();

    await user.type(within(dialog).getByRole('searchbox', { name: 'Find an issue' }), 'zzz');
    expect(await within(dialog).findByText('No issues match.')).toBeTruthy();
  });

  it('is not offered for a cycle that is over, or once the team has turned cycles off', () => {
    open(1);
    expect(screen.queryByRole('button', { name: 'Add issues to cycle' })).toBeNull();
    cleanup();
    open(3, { team: cyclePagesRows.team.map((team) => ({ ...team, cycles_enabled: false })) });
    expect(screen.queryByRole('button', { name: 'Add issues to cycle' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add issues' })).toBeNull();
  });
});
