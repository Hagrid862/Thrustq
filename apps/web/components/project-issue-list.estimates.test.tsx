// @vitest-environment jsdom
/**
 * #702 in the project list on the real sync engine: the estimate on a row, its picker, and "Set estimate…" for the
 * marked issues.
 */
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetAnnouncements } from '../lib/announce';
import { rows, useFreshIndexedDb, WEB } from '../lib/local-db/testing';
import { rowText } from '../lib/testing/command-menu';
import { setViewportWidth } from '../lib/testing/viewport';
import { clearToasts } from '../lib/toast';
import { clearSelectionMemory } from '../lib/use-selection';
import { closeEngines, issue, issueId, openBulk } from './bulk-testing';
import { ProjectIssueList } from './project-issue-list';

vi.mock('next/navigation', () => ({
  useParams: () => ({ workspace: 'acme' }),
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => '/acme',
}));
vi.mock('./create-issue-provider', () => ({ useCreateIssue: () => ({ open: vi.fn() }) }));

const list = <ProjectIssueList projectId={WEB} workspace="acme" />;

/** The list with the project's team on `scale`. */
async function open(
  overrides: Parameters<typeof issue>[1][] = [{}, {}, {}],
  scale: 'none' | 'fibonacci' | 'tshirt' = 'fibonacci',
) {
  const issues = overrides.map((override, index) => issue(index + 1, override));
  const opened = await openBulk(issues, list);
  act(() => {
    opened.store.batch((tx) => {
      const [team] = opened.store.rows('team');
      tx.putConfirmed('team', { ...(team ?? rows.team()), estimate_scale: scale });
    });
  });
  return opened;
}

type User = Awaited<ReturnType<typeof open>>['user'];

async function menu(user: User, typed: string) {
  await user.keyboard('{Control>}k{/Control}');
  await screen.findByRole('dialog', { name: 'Command menu' });
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('combobox')));
  if (typed) await user.keyboard(typed);
}

const options = () => within(screen.getByRole('listbox')).getAllByRole('option').map(rowText);

const estimate = (store: Awaited<ReturnType<typeof open>>['store'], n: number) =>
  store.row('issue', issueId(n))?.estimate;

beforeEach(() => {
  useFreshIndexedDb();
  window.localStorage.clear();
  setViewportWidth(1440);
  resetAnnouncements();
});
afterEach(() => {
  closeEngines();
  clearSelectionMemory();
  cleanup();
  clearToasts();
});

describe('estimates in a list (#702)', () => {
  it('shows one only where there is one, as the team reads it, and changes it from the row', async () => {
    const { user, store } = await open([{ estimate: 5 }, {}], 'tshirt');
    const cell = screen.getByRole('button', { name: 'Estimate: L' });
    expect(screen.queryByRole('button', { name: 'Estimate: No estimate' })).toBeNull();
    await user.click(cell);
    await screen.findByRole('listbox', { name: 'Set estimate' });
    await waitFor(() => expect(document.activeElement?.getAttribute('role')).toBe('combobox'));
    await user.keyboard('xl{Enter}');
    await waitFor(() => expect(estimate(store, 1)).toBe(8));
  });

  it('shows none while the team has estimates off, and offers no command for them', async () => {
    const { user } = await open([{ estimate: 5 }], 'none');
    expect(screen.queryByRole('button', { name: /^Estimate:/ })).toBeNull();
    await user.keyboard('j');
    await menu(user, 'estimate');
    expect(screen.queryByRole('option', { name: /Set estimate/ })).toBeNull();
  });

  it('sets and removes the estimate of the marked issues', async () => {
    const { user, store } = await open();
    await user.keyboard('jxjx');
    await menu(user, 'estimate{Enter}');
    expect(options()).toEqual(['No estimateCurrent', '1 point', '2 points', '3 points', '5 points', '8 points']);
    await user.keyboard('5{Enter}');
    await waitFor(() => expect(estimate(store, 1)).toBe(5));
    expect(estimate(store, 2)).toBe(5);
    expect(estimate(store, 3)).toBeNull();
    await menu(user, 'estimate{Enter}no est{Enter}');
    await waitFor(() => expect(estimate(store, 1)).toBeNull());
  });
});
