// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetCollapsedForTests } from '../lib/filters/panel-sections';
import { TEAM } from '../lib/local-db/testing';
import { StoreProvider } from '../lib/store';
import { listRows, listStore } from '../lib/store/list-fixture';
import { BEN } from '../lib/store/sidebar-fixture';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import { setViewportWidth } from '../lib/testing/viewport';
import { AppShell } from './app-shell';
import { IssueJumpCommands } from './command-menu-issues';
import { CommandMenuProvider } from './command-menu-provider';
import { fakeEngine, pulled } from './list-view-testing';
import { MyIssuesView } from './my-issues-view';
import { ProjectView } from './project-view';
import { ShellHeader } from './shell-header';
import { Sidebar } from './sidebar';
import { TeamView } from './team-view';

/** The ways into the command menu and from it to the filters (#447), each by keyboard and by pointer. */

vi.mock('./create-issue-provider', () => ({ useCreateIssue: () => ({ open: vi.fn() }) }));
vi.mock('next/navigation', async () => (await import('../lib/testing/search-params')).navigationMock());

function setup(page: React.ReactNode) {
  render(
    // Not `ListProviders`: `AppShell` has the sidebar's provider, and two would bind `⌘\` twice.
    <StoreProvider store={listStore()}>
      <SyncEngineProvider value={fakeEngine(pulled) as never}>
        <SyncIdentityProvider value={{ userId: BEN, workspaceId: listRows.workspace[0]?.id as string }}>
          <CommandMenuProvider>
            <IssueJumpCommands workspace="acme" />
            <AppShell sidebar={<Sidebar workspace="acme" />}>{page}</AppShell>
          </CommandMenuProvider>
        </SyncIdentityProvider>
      </SyncEngineProvider>
    </StoreProvider>,
  );
  return userEvent.setup();
}

type User = ReturnType<typeof userEvent.setup>;

const menu = () => screen.findByRole('dialog', { name: 'Command menu' });
const closed = () => waitFor(() => expect(screen.queryByRole('dialog', { name: 'Command menu' })).toBeNull());
const panel = () => screen.getByRole('complementary', { name: 'Filters' });
const firstSection = () => within(panel()).getByRole('button', { name: 'Status' });

async function openMenu(user: User) {
  await user.keyboard('{Control>}k{/Control}');
  await menu();
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('combobox')));
}

/** Lets whatever still wants the focus take it, so a check doesn't pass on a focus that is about to be lost. */
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 100)));

/** Tabs until `element` has focus: it must be reachable without a pointer. */
async function tabTo(user: User, element: HTMLElement) {
  for (let presses = 0; presses < 60 && document.activeElement !== element; presses++) await user.tab();
  expect(document.activeElement).toBe(element);
}

beforeEach(() => {
  window.history.replaceState(null, '', '/acme/team');
  window.localStorage.clear();
  resetCollapsedForTests();
  setViewportWidth(1440);
});
afterEach(cleanup);

describe('"Filter…" in the command menu', () => {
  it.each([
    ['a project', <ProjectView key="p" workspace="acme" prefix="WEB" />],
    ['a team', <TeamView key="t" workspace="acme" teamId={TEAM} />],
    ['My issues', <MyIssuesView key="m" workspace="acme" />],
  ])('opens the filters panel of %s from the keyboard, with focus in it', async (_name, page) => {
    const user = setup(page);
    expect(screen.queryByRole('complementary', { name: 'Filters' })).toBeNull();
    await openMenu(user);
    await user.keyboard('filter{Enter}');
    await closed();
    await waitFor(() => expect(document.activeElement).toBe(firstSection()));
  });

  it('opens it with a click', async () => {
    const user = setup(<ProjectView workspace="acme" prefix="WEB" />);
    await openMenu(user);
    await user.click(screen.getByRole('option', { name: 'Filter…' }));
    await closed();
    await waitFor(() => expect(document.activeElement).toBe(firstSection()));
  });

  // The menu gives focus back to where it was opened from; the panel has to take it after that, not before.
  it.each([
    ['the Filter button', () => within(screen.getByRole('banner')).getByRole('button', { name: /^Filter/ })],
    ['the sidebar row', () => screen.getByRole('button', { name: /^Search issues…/ })],
    ['an issue of the list', () => within(screen.getByRole('main')).getAllByRole('link')[0] as HTMLElement],
  ])('keeps focus in the panel when the menu was opened from %s', async (_name, opener) => {
    const user = setup(<ProjectView workspace="acme" prefix="WEB" />);
    opener().focus();
    expect(document.activeElement).toBe(opener());
    await openMenu(user);
    await user.keyboard('filter{Enter}');
    await closed();
    await waitFor(() => expect(document.activeElement).toBe(firstSection()));
    await settle();
    expect(document.activeElement).toBe(firstSection());
  });

  it('moves focus into a panel that is open already, and leaves it open', async () => {
    const user = setup(<ProjectView workspace="acme" prefix="WEB" />);
    const toggle = within(screen.getByRole('banner')).getByRole('button', { name: /^Filter/ });
    await user.click(toggle);
    toggle.focus();
    await openMenu(user);
    await user.keyboard('filter{Enter}');
    await closed();
    await waitFor(() => expect(document.activeElement).toBe(firstSection()));
  });

  it('opens the overlay below 1024 px', async () => {
    setViewportWidth(800);
    const user = setup(<ProjectView workspace="acme" prefix="WEB" />);
    await openMenu(user);
    await user.keyboard('filter{Enter}');
    await closed();
    expect(await screen.findByRole('dialog', { name: 'Filters' })).toBeDefined();
  });

  it('is not listed where there is no list', async () => {
    const user = setup(<ShellHeader title="Members" />);
    await openMenu(user);
    expect(screen.queryByRole('option', { name: 'Filter…' })).toBeNull();
  });
});

describe('the search button of the phone header', () => {
  const button = () => within(screen.getByRole('banner')).getByRole('button', { name: 'Search' });

  beforeEach(() => setViewportWidth(390, 'coarse'));

  it('is there below 768 px only, with a 44 px target', () => {
    setup(<ShellHeader title="Members" />);
    expect(button().className).toContain('md:hidden');
    expect(button().className).toContain('max-md:size-11');
  });

  it('opens the command menu as a bottom sheet with a tap, and the filters from it', async () => {
    const user = setup(<ProjectView workspace="acme" prefix="WEB" />);
    await user.click(button());
    const sheet = await menu();
    expect(sheet.className).toContain('sheet-dialog');
    // A phone has no `Esc`: the button says what it does, and there are no key hints.
    expect(within(sheet).getByRole('button', { name: 'Close menu, Close' })).toBeDefined();
    expect(sheet.className).toContain('[data-command-footer]]:hidden');
    // The first level, with the actions, not the issue search step.
    expect(within(sheet).getByRole('combobox', { name: 'Type a command or search…' })).toBeDefined();
    await user.click(within(sheet).getByRole('option', { name: 'Filter…' }));
    await closed();
    expect(await screen.findByRole('dialog', { name: 'Filters' })).toBeDefined();
  });

  it('opens it from the keyboard, and `Esc` returns focus to it', async () => {
    const user = setup(<ShellHeader title="Members" />);
    await tabTo(user, button());
    await user.keyboard('{Enter}');
    await menu();
    await user.keyboard('{Escape}');
    await closed();
    await waitFor(() => expect(document.activeElement).toBe(button()));
  });
});

describe('the sidebar row "Search issues…"', () => {
  const row = () =>
    within(screen.getByRole('navigation', { name: 'Sidebar' })).getByRole('button', { name: /^Search issues…/ });

  it.each(['pointer', 'keyboard'])('opens the command menu in search mode with the %s', async (input) => {
    const user = setup(<ShellHeader title="Members" />);
    if (input === 'pointer') await user.click(row());
    else {
      await tabTo(user, row());
      await user.keyboard('{Enter}');
    }
    const search = await menu();
    expect(within(search).getByRole('combobox', { name: /^Search issues/ })).toBeDefined();
    expect(within(search).queryByRole('option')).toBeNull();
  });
});
