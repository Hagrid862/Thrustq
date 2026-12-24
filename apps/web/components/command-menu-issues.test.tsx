// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { SyncRow } from '@thrustq/shared';
import { type ReactNode, useMemo, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearRecentIssues, recordRecentIssue } from '../lib/issue/recent';
import { ISSUE_JUMP_LIMIT, searchIssues } from '../lib/issue/search';
import { id, rows, WEB } from '../lib/local-db/testing';
import { StoreProvider } from '../lib/store/hooks';
import { KEYS, LOGIN, listRows, listStore, OPS_TASK } from '../lib/store/list-fixture';
import { ANA, BEN, OPS, SECURITY, sidebarRows } from '../lib/store/sidebar-fixture';
import { Store } from '../lib/store/store';
import { SyncIdentityProvider } from '../lib/sync/provider';
import { slowdown, timeCalibration } from '../lib/testing/budget';
import { IssueJumpCommands } from './command-menu-issues';
import { CommandMenuProvider, useRegisterCommands } from './command-menu-provider';

const navigation = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: navigation.push }), usePathname: () => '/acme' }));
vi.mock('../lib/issue/search', { spy: true });

const WORKSPACE = sidebarRows.workspace[0]?.id as string;

/** A screen whose commands change, as the issue commands do when `J` moves the focused issue. */
function ChangingCommands() {
  const [focused, setFocused] = useState(0);
  const source = useMemo(
    () => ({
      id: 'focused',
      commands: [{ id: 'focused', title: `Copy issue ${focused}`, group: 'actions' as const, run: () => {} }],
    }),
    [focused],
  );
  useRegisterCommands(source);
  return (
    <button type="button" onClick={() => setFocused(focused + 1)}>
      Focus the next issue
    </button>
  );
}

function setup(userId: string, store: Store = listStore(), extra?: ReactNode) {
  const user = userEvent.setup();
  render(
    <StoreProvider store={store}>
      <SyncIdentityProvider value={{ userId, workspaceId: WORKSPACE }}>
        <CommandMenuProvider>
          <IssueJumpCommands workspace="acme" />
          {extra}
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
/** The issues listed, whatever else the menu lists next to them. */
const issueOptions = () => {
  const group = screen.queryByRole('group', { name: 'Issues' });
  return group ? within(group).queryAllByRole('option') : [];
};
const titles = () => issueOptions().map((option) => option.textContent);

describe('IssueJumpCommands in the command menu', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    window.localStorage.clear(); // Recent searches (#706) would show in the next test's empty search.
  });

  it('searches again, with the menu open, once the comments are read', async () => {
    const store = listStore();
    store.batch((tx) => tx.setPartial(true));
    const user = setup(BEN, store);
    await open(user);
    await user.keyboard('tangerine');
    expect(issueOptions()).toHaveLength(0);

    act(() => {
      const issueId = listRows.issue[0]?.id as string;
      store.stage('comment', [{ ...rows.comment(id('e9'), issueId), body: 'Seen with tangerine' }]);
      store.batch((tx) => tx.setPartial(false));
    });

    await waitFor(() => expect(issueOptions()).toHaveLength(1));
    expect(titles()[0]).toContain('Comment: Seen with tangerine');
  });

  it('lists no issue until something is typed', async () => {
    const user = setup(BEN);
    await open(user);
    expect(issueOptions()).toHaveLength(0);
    expect(screen.queryByRole('group', { name: 'Issues' })).toBeNull();
  });

  it('lists issues by title as you type, under Issues, with the ID and the status', async () => {
    const user = setup(BEN);
    await open(user);
    await user.keyboard('log');
    expect(titles()).toEqual(['WEB-1Fix the login']);
    const group = screen.getByRole('group', { name: 'Issues' });
    expect(group.contains(issueOptions()[0] as HTMLElement)).toBe(true);
    // The status is named, so it isn't only a colour.
    expect(issueOptions()[0]?.querySelector('svg')?.getAttribute('aria-label')).toBe('In Progress');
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

  it.each([
    ['/', '/'],
    ['⌘K', '{Control>}k{/Control}'],
  ])('runs no search after the menu opened with %s has closed (#605)', async (_, keys) => {
    const user = setup(BEN, listStore(), <ChangingCommands />);
    await user.keyboard(keys);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('combobox')));
    await user.keyboard('login');
    expect(titles()).toEqual(['WEB-1Fix the login']);
    vi.mocked(searchIssues).mockClear();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await user.click(screen.getByRole('button', { name: 'Focus the next issue' }));
    expect(searchIssues).not.toHaveBeenCalled();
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

const searchOpen = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.keyboard('/');
  await screen.findByRole('dialog', { name: 'Command menu' });
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('combobox')));
};

/** An issue that moved: Rotate keys (SEC-1, Ben's private project) was WEB-9, Restore the backup (OPS-1) was WEB-8. */
const movedStore = () =>
  listStore({
    issue_alias: [
      rows.alias(id('e90'), KEYS, WEB, 9),
      rows.alias(id('e91'), KEYS, SECURITY, 1),
      rows.alias(id('e92'), OPS_TASK, WEB, 8),
      rows.alias(id('e93'), OPS_TASK, OPS, 1),
    ],
  } as never);

describe('search with / (F11)', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    window.localStorage.clear(); // Recent searches (#706) would show in the next test's empty search.
  });

  it('opens the menu in a search with focus in the field and nothing listed', async () => {
    const user = setup(BEN);
    await searchOpen(user);
    expect(screen.getByRole('combobox').getAttribute('placeholder')).toBe('Search issues…');
    expect(options()).toHaveLength(0);
    // It is the first level: there is no chip to leave, and Esc is "Close".
    expect(screen.queryByRole('button', { name: /, back$/ })).toBeNull();
    expect(screen.getByText('Close')).toBeTruthy();
  });

  it('lists only issues as you type, by title and by ID, with the ID and the status', async () => {
    const user = setup(BEN);
    await searchOpen(user);
    await user.keyboard('the');
    expect(options().map((option) => option.textContent)).toEqual(
      ['WEB-1Fix the login', 'WEB-2Plan the quarter'].sort(),
    );
    expect(options()[0]?.querySelector('svg')?.getAttribute('aria-label')).toBeTruthy();
    await user.clear(screen.getByRole('combobox'));
    await user.keyboard('web-2');
    expect(titles()).toEqual(['WEB-2Plan the quarter']);
    // A command of the menu is not an issue: "search" finds no "Search issues" row here.
    await user.clear(screen.getByRole('combobox'));
    await user.keyboard('search');
    expect(options()).toHaveLength(0);
    expect(screen.getByText('No results')).toBeTruthy();
  });

  it('moves with the arrow keys and opens the issue with Enter', async () => {
    const user = setup(BEN);
    await searchOpen(user);
    await user.keyboard('the{ArrowDown}{Enter}');
    expect(navigation.push).toHaveBeenCalledWith('/acme/issue/WEB-2');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('closes with Esc and gives focus back', async () => {
    const user = setup(BEN);
    screen.getByRole('button', { name: 'Page' }).focus();
    await searchOpen(user);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Page' }));
  });

  it('does not open while typing in a field: the / goes into the field', async () => {
    const user = setup(BEN);
    await open(user);
    await user.keyboard('/');
    expect((screen.getByRole('combobox') as HTMLInputElement).value).toBe('/');
    expect(screen.getByRole('combobox').getAttribute('placeholder')).toBe('Type a command or search…');
  });

  it('is also a command of the menu: Search issues, with the / key, opens the same step', async () => {
    const user = setup(BEN);
    await open(user);
    const row = screen.getByRole('option', { name: /Search issues/ });
    expect(row.getAttribute('aria-keyshortcuts')).toBe('/');
    await user.click(row);
    expect(screen.getByRole('button', { name: /, back$/ })).toBeTruthy();
    expect(screen.getByRole('combobox').getAttribute('placeholder')).toBe('Search issues…');
    await user.keyboard('login');
    expect(titles()).toEqual(['WEB-1Fix the login']);
    // From here Esc goes back to the commands, like any step.
    await user.keyboard('{Escape}');
    expect(screen.getByRole('combobox').getAttribute('placeholder')).toBe('Type a command or search…');
  });

  it('does not put the Search issues command above the issues the typed words find', async () => {
    const store = new Store();
    store.batch((tx) =>
      tx.replaceConfirmed({
        ...sidebarRows,
        issue: [{ ...rows.issue(id('d80'), WEB, 3), title: 'Search results page' }],
      }),
    );
    const user = setup(BEN, store);
    await open(user);
    // A word the command's title has too, so only the command's `idleOnly` keeps it out.
    await user.keyboard('search');
    // Read before Enter: Enter closes the menu, so nothing in it can be checked after.
    expect(options()[0]?.textContent).toBe('WEB-3Search results page');
    await user.keyboard('{Enter}');
    expect(navigation.push).toHaveBeenCalledWith('/acme/issue/WEB-3');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('finds an issue by an old ID, shows "moved to" and opens it by its current ID', async () => {
    const user = setup(BEN, movedStore());
    await searchOpen(user);
    await user.keyboard('web-9');
    expect(options().map((option) => option.textContent)).toEqual(['WEB-9Rotate keysmoved to SEC-1']);
    await user.keyboard('{Enter}');
    expect(navigation.push).toHaveBeenCalledWith('/acme/issue/SEC-1');
  });

  it('shows the old ID in the ⌘K menu too', async () => {
    const user = setup(BEN, movedStore());
    await open(user);
    await user.keyboard('web-9');
    expect(titles()).toEqual(['WEB-9Rotate keysmoved to SEC-1']);
  });

  it('never shows an issue outside the local copy or one the person cannot see', async () => {
    const user = setup(BEN, movedStore());
    await searchOpen(user);
    await user.keyboard('web-8');
    expect(screen.getByText('No results')).toBeTruthy();
    await user.clear(screen.getByRole('combobox'));
    await user.keyboard('backup');
    expect(screen.getByText('No results')).toBeTruthy();
    // An ID nobody in the copy holds (the server may have it) is no result either.
    await user.clear(screen.getByRole('combobox'));
    await user.keyboard('web-404');
    expect(screen.getByText('No results')).toBeTruthy();
  });

  it('reads the copy as it is at each keystroke: a title changed meanwhile is found by its new words', async () => {
    const store = listStore();
    const user = setup(BEN, store);
    await searchOpen(user);
    await user.keyboard('sign-i');
    expect(options()).toHaveLength(0);
    act(() =>
      store.batch((tx) =>
        tx.addLayers([
          {
            id: 'm1',
            apply: (view) =>
              view.put('issue', { ...(listRows.issue[0] as SyncRow<'issue'>), title: 'Fix the sign-in' }),
          },
        ]),
      ),
    );
    await user.keyboard('n');
    expect(titles()).toEqual(['WEB-1Fix the sign-in']);
  });

  it('works with no network: it reads the local copy only', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    try {
      const user = setup(BEN, movedStore());
      await searchOpen(user);
      await user.keyboard('web-9{Enter}');
      expect(navigation.push).toHaveBeenCalledWith('/acme/issue/SEC-1');
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    }
  });
});

describe('search in descriptions and comments (#131)', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    window.localStorage.clear(); // Recent searches (#706) would show in the next test's empty search.
  });

  const textStore = () => {
    const store = new Store();
    store.batch((tx) =>
      tx.replaceConfirmed({
        ...sidebarRows,
        issue: [
          { ...rows.issue(id('d80'), WEB, 1), title: 'Crash on start', description: 'It crashes on iOS Safari.' },
          { ...rows.issue(id('d81'), WEB, 2), title: 'Slow board' },
          { ...rows.issue(id('d82'), OPS, 1), title: 'Quiet title', description: 'The vault code is in the doc.' },
        ],
        comment: [
          { ...rows.comment(id('e80'), id('d81')), body: 'Reproduced on a Pixel with Tangerine.' },
          { ...rows.comment(id('e81'), id('d82')), body: 'Rotate the vault now.' },
        ],
      } as never),
    );
    store.batch((tx) => tx.setStatus('ready'));
    return store;
  };

  it('lists the issue with the snippet of its description, in the / search', async () => {
    const user = setup(BEN, textStore());
    await searchOpen(user);
    await user.keyboard('safari');
    expect(options().map((option) => option.textContent)).toEqual(['WEB-1Crash on startIt crashes on iOS Safari.']);
    await user.keyboard('{Enter}');
    expect(navigation.push).toHaveBeenCalledWith('/acme/issue/WEB-1');
  });

  it('labels a snippet from a comment, in the ⌘K menu too', async () => {
    const user = setup(BEN, textStore());
    await open(user);
    await user.keyboard('tangerine');
    expect(titles()).toEqual(['WEB-2Slow boardComment: Reproduced on a Pixel with Tangerine.']);
  });

  const marks = (option: HTMLElement) => Array.from(option.querySelectorAll('mark')).map((mark) => mark.textContent);

  it('marks the typed words in the title and the snippet, and the text reads the same', async () => {
    const user = setup(BEN, textStore());
    await searchOpen(user);
    await user.keyboard('crash');
    const [title] = options();
    expect(marks(title as HTMLElement)).toEqual(['Crash']);
    expect(title?.textContent).toBe('WEB-1Crash on start');
    await user.clear(screen.getByRole('combobox'));
    await user.keyboard('safari');
    const [snippet] = options();
    expect(marks(snippet as HTMLElement)).toEqual(['Safari']);
    expect(snippet?.textContent).toBe('WEB-1Crash on startIt crashes on iOS Safari.');
  });

  it('marks the word of a comment, not the label before it', async () => {
    const user = setup(BEN, textStore());
    await open(user);
    await user.keyboard('tangerine');
    const [option] = issueOptions();
    expect(marks(option as HTMLElement)).toEqual(['Tangerine']);
    expect(option?.textContent).toBe('WEB-2Slow boardComment: Reproduced on a Pixel with Tangerine.');
  });

  it('marks nothing when an ID finds the issue (the ID is no title match)', async () => {
    const user = setup(BEN, textStore());
    await searchOpen(user);
    await user.keyboard('web-2');
    expect(options().map((option) => marks(option))).toEqual([[]]);
  });

  it('shows markup in a title as text and marks it, never as HTML', async () => {
    const store = new Store();
    store.batch((tx) =>
      tx.replaceConfirmed({
        ...sidebarRows,
        issue: [
          {
            ...rows.issue(id('d90'), WEB, 1),
            title: '<img src=x onerror=alert(1)> & "Img"',
            description: '<b>bold</b> img',
          },
        ],
      } as never),
    );
    store.batch((tx) => tx.setStatus('ready'));
    const user = setup(BEN, store);
    await searchOpen(user);
    await user.keyboard('img');
    const [option] = options();
    expect(option?.querySelector('img, b')).toBeNull();
    expect(marks(option as HTMLElement)).toEqual(['img', 'Img']);
    expect(option?.textContent).toContain('<img src=x onerror=alert(1)> & "Img"');
  });

  it('lists title matches before text matches, and never text of an issue the person cannot see', async () => {
    const user = setup(BEN, textStore());
    await searchOpen(user);
    await user.keyboard('vault');
    expect(screen.getByText('No results')).toBeTruthy();
    await user.clear(screen.getByRole('combobox'));
    await user.keyboard('slow');
    expect(options().map((option) => option.textContent)).toEqual(['WEB-2Slow board']);
  });

  it('gives an owner the private issue found by its comment', async () => {
    const user = setup(ANA, textStore());
    await searchOpen(user);
    await user.keyboard('rotate');
    expect(options().map((option) => option.textContent)).toEqual(['OPS-1Quiet titleComment: Rotate the vault now.']);
  });
});

describe('the command menu with 1,000 issues', () => {
  afterEach(cleanup);

  /** A laptop needs about 25 ms per keystroke here (jsdom); the bound is generous for CI. */
  const KEYSTROKE_BUDGET_MS = 400;

  const thousand = () => {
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
    return store;
  };

  it('draws at most the capped list and updates within the budget while typing', async () => {
    const user = setup(BEN, thousand());
    await open(user);
    const input = screen.getByRole('combobox');
    const calibration = [timeCalibration(), timeCalibration()];
    const times: number[] = [];
    for (const character of 'rework bill') {
      const start = performance.now();
      await user.type(input, character);
      times.push(performance.now() - start);
      expect(issueOptions().length).toBeLessThanOrEqual(ISSUE_JUMP_LIMIT);
    }
    calibration.push(timeCalibration());
    const factor = slowdown(calibration);
    // `user.type` itself takes a few ms per key; the whole keystroke, search and re-render included, is timed.
    console.info(
      `command menu, 1,000 issues: slowest keystroke ${Math.max(...times).toFixed(0)} ms, median ${[...times].sort((a, b) => a - b)[Math.floor(times.length / 2)]?.toFixed(0)} ms, ${options().length} rows in the DOM (bound ${KEYSTROKE_BUDGET_MS * factor} ms)`,
    );
    expect(issueOptions()).toHaveLength(ISSUE_JUMP_LIMIT);
    expect(Math.max(...times)).toBeLessThan(KEYSTROKE_BUDGET_MS * factor);
  });

  it('does the same in the / search: results of a keystroke within the budget', async () => {
    const user = setup(BEN, thousand());
    await searchOpen(user);
    const input = screen.getByRole('combobox');
    const calibration = [timeCalibration(), timeCalibration()];
    const times: number[] = [];
    for (const character of 'rework bill') {
      const start = performance.now();
      await user.type(input, character);
      times.push(performance.now() - start);
      // The issues, and "See all" after them when there are more (#706).
      expect(options().length).toBeLessThanOrEqual(ISSUE_JUMP_LIMIT + 1);
    }
    calibration.push(timeCalibration());
    const factor = slowdown(calibration);
    console.info(
      `/ search, 1,000 issues: slowest keystroke ${Math.max(...times).toFixed(0)} ms, median ${[...times].sort((a, b) => a - b)[Math.floor(times.length / 2)]?.toFixed(0)} ms, ${options().length} rows in the DOM (bound ${KEYSTROKE_BUDGET_MS * factor} ms)`,
    );
    expect(options()).toHaveLength(ISSUE_JUMP_LIMIT + 1);
    expect(options().at(-1)?.textContent).toMatch(/^See all \d+ results$/);
    expect(Math.max(...times)).toBeLessThan(KEYSTROKE_BUDGET_MS * factor);
  });
});

describe('Recently viewed (#699)', () => {
  afterEach(() => {
    cleanup();
    clearRecentIssues();
    vi.clearAllMocks();
  });

  const recent = () =>
    within(screen.getByRole('group', { name: 'Recently viewed' }))
      .getAllByRole('option')
      .map((option) => option.textContent);

  it('lists the issues opened last that the person may see, until something is typed', async () => {
    // Ben can't see the private Ops.
    for (const issueId of [LOGIN, OPS_TASK, KEYS]) recordRecentIssue(WORKSPACE, BEN, issueId);
    const user = setup(BEN);
    await open(user);
    expect(recent()).toEqual(['SEC-1Rotate keys', 'WEB-1Fix the login']);
    await user.keyboard('rotate');
    expect(screen.queryByRole('group', { name: 'Recently viewed' })).toBeNull();
  });

  it('opens the issue', async () => {
    recordRecentIssue(WORKSPACE, BEN, LOGIN);
    const user = setup(BEN);
    await open(user);
    await user.click(screen.getByRole('option', { name: /Fix the login/ }));
    expect(navigation.push).toHaveBeenCalledWith('/acme/issue/WEB-1');
  });

  it('has no section before any issue was opened', async () => {
    const user = setup(BEN);
    await open(user);
    expect(screen.queryByRole('group', { name: 'Recently viewed' })).toBeNull();
  });
});
