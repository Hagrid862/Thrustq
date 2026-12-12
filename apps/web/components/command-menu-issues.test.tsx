// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ISSUE_JUMP_LIMIT } from '../lib/issue/search';
import { id, rows, WEB } from '../lib/local-db/testing';
import { StoreProvider } from '../lib/store/hooks';
import { listStore } from '../lib/store/list-fixture';
import { ANA, BEN, sidebarRows } from '../lib/store/sidebar-fixture';
import { Store } from '../lib/store/store';
import { SyncIdentityProvider } from '../lib/sync/provider';
import { slowdown, timeCalibration } from '../lib/testing/budget';
import { IssueJumpCommands } from './command-menu-issues';
import { CommandMenuProvider } from './command-menu-provider';

const navigation = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: navigation.push }), usePathname: () => '/acme' }));

const WORKSPACE = sidebarRows.workspace[0]?.id as string;

function setup(userId: string, store: Store = listStore()) {
  const user = userEvent.setup();
  render(
    <StoreProvider store={store}>
      <SyncIdentityProvider value={{ userId, workspaceId: WORKSPACE }}>
        <CommandMenuProvider>
          <IssueJumpCommands workspace="acme" />
          <button type="button">Page</button>
        </CommandMenuProvider>
      </SyncIdentityProvider>
    </StoreProvider>,
  );
  return user;
}

const open = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.keyboard('{Control>}k{/Control}');
  await screen.findByRole('dialog', { name: 'Command menu' });
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('combobox')));
};
const options = () => screen.queryAllByRole('option');
const titles = () => options().map((option) => option.textContent);

describe('IssueJumpCommands in the command menu', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('lists no issue until something is typed', async () => {
    const user = setup(BEN);
    await open(user);
    expect(options()).toHaveLength(0);
  });

  it('lists issues by title as you type, under Issues, with the ID and the status', async () => {
    const user = setup(BEN);
    await open(user);
    await user.keyboard('log');
    expect(titles()).toEqual(['WEB-1Fix the login']);
    const group = screen.getByRole('group', { name: 'Issues' });
    expect(group.contains(options()[0] as HTMLElement)).toBe(true);
    // The status is named, so it isn't only a colour.
    expect(options()[0]?.querySelector('svg')?.getAttribute('aria-label')).toBe('In Progress');
    await user.clear(screen.getByRole('combobox'));
    await user.keyboard('the');
    expect(titles().sort()).toEqual(['WEB-1Fix the login', 'WEB-2Plan the quarter']);
  });

  it('opens the issue by its ID with Enter and closes the menu', async () => {
    const user = setup(BEN);
    await open(user);
    await user.keyboard('rotate{Enter}');
    expect(navigation.push).toHaveBeenCalledWith('/acme/issue/SEC-1');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('finds an issue by its ID', async () => {
    const user = setup(BEN);
    await open(user);
    await user.keyboard('web-2');
    expect(titles()).toEqual(['WEB-2Plan the quarter']);
    await user.keyboard('{Enter}');
    expect(navigation.push).toHaveBeenCalledWith('/acme/issue/WEB-2');
  });

  it('opens an issue the server has not numbered yet by its UUID', async () => {
    const draft = id('d70');
    const store = new Store();
    store.batch((tx) =>
      tx.replaceConfirmed({ ...sidebarRows, issue: [{ ...rows.issue(draft, WEB, 0), title: 'Drafted offline' }] }),
    );
    const user = setup(BEN, store);
    await open(user);
    await user.keyboard('drafted');
    expect(titles()).toEqual(['WEB-?Drafted offline']);
    await user.keyboard('{Enter}');
    expect(navigation.push).toHaveBeenCalledWith(`/acme/issue/${draft}`);
  });

  it('shows "No results" for no match, and never an issue the person cannot see', async () => {
    const user = setup(BEN);
    await open(user);
    await user.keyboard('backup');
    expect(screen.getByText('No results')).toBeTruthy();
    await user.clear(screen.getByRole('combobox'));
    await user.keyboard('ops-1');
    expect(screen.getByText('No results')).toBeTruthy();
  });

  it('gives an owner every issue of the copy', async () => {
    const user = setup(ANA);
    await open(user);
    await user.keyboard('backup');
    expect(titles()).toEqual(['OPS-1Restore the backup']);
  });

  it('works with no network: it reads the local copy only', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    try {
      const user = setup(BEN);
      await open(user);
      await user.keyboard('login{Enter}');
      expect(navigation.push).toHaveBeenCalledWith('/acme/issue/WEB-1');
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    }
  });
});

describe('the command menu with 1,000 issues', () => {
  afterEach(cleanup);

  /** A laptop needs about 25 ms per keystroke here (jsdom); the bound is generous for CI. */
  const KEYSTROKE_BUDGET_MS = 400;

  it('draws at most the capped list and updates within the budget while typing', async () => {
    const store = new Store();
    store.batch((tx) =>
      tx.replaceConfirmed({
        ...sidebarRows,
        issue: Array.from({ length: 1_000 }, (_, i) => ({
          ...rows.issue(id(`1${i.toString(16).padStart(5, '0')}`), WEB, i + 1),
          title: `Rework the ${['billing', 'sign-in', 'board', 'search', 'import'][i % 5]} flow, part ${i}`,
        })),
      }),
    );
    const user = setup(BEN, store);
    await open(user);
    const input = screen.getByRole('combobox');
    const calibration = [timeCalibration(), timeCalibration()];
    const times: number[] = [];
    for (const character of 'rework bill') {
      const start = performance.now();
      await user.type(input, character);
      times.push(performance.now() - start);
      expect(options().length).toBeLessThanOrEqual(ISSUE_JUMP_LIMIT);
    }
    calibration.push(timeCalibration());
    const factor = slowdown(calibration);
    // `user.type` itself takes a few ms per key; the whole keystroke, search and re-render included, is timed.
    console.info(
      `command menu, 1,000 issues: slowest keystroke ${Math.max(...times).toFixed(0)} ms, median ${[...times].sort((a, b) => a - b)[Math.floor(times.length / 2)]?.toFixed(0)} ms, ${options().length} rows in the DOM (bound ${KEYSTROKE_BUDGET_MS * factor} ms)`,
    );
    expect(options()).toHaveLength(ISSUE_JUMP_LIMIT);
    expect(Math.max(...times)).toBeLessThan(KEYSTROKE_BUDGET_MS * factor);
  });
});
