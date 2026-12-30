// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { SyncRow } from '@thrustq/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { noteOwnChange, resetAnnouncements } from '../lib/announce';
import { id, rows, WEB } from '../lib/local-db/testing';
import { StoreProvider } from '../lib/store/hooks';
import { ISSUE, issueRows, issueStore } from '../lib/store/issue-fixture';
import { ANA, BEN, WEBSITE } from '../lib/store/sidebar-fixture';
import type { Store } from '../lib/store/store';
import type { SyncEngine } from '../lib/sync';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import { description } from '../lib/testing/description';
import { typeDay } from '../lib/testing/fields';
import { toast } from '../lib/toast';
import { fakeEngine, IDLE, OFFLINE } from './issue-picker-testing';
import { IssueView } from './issue-view';

vi.mock('next/navigation', () => ({ useParams: () => ({ workspace: 'acme' }), useRouter: () => ({ push: vi.fn() }) }));
vi.mock('../lib/toast', () => ({ toast: vi.fn() }));

const WORKSPACE = id('1');

type Setup = { store?: Store; engine?: SyncEngine | null; userId?: string; issueRef?: string };

function setup({ store = issueStore(), engine, userId = ANA, issueRef = 'WEB-42' }: Setup = {}) {
  const fake = fakeEngine();
  const user = userEvent.setup();
  render(
    <StoreProvider store={store}>
      <SyncIdentityProvider value={{ userId, workspaceId: WORKSPACE }}>
        <SyncEngineProvider value={engine === undefined ? fake.engine : engine}>
          <IssueView workspace="acme" issueRef={issueRef} />
        </SyncEngineProvider>
      </SyncIdentityProvider>
    </StoreProvider>,
  );
  return { user, store, mutate: fake.mutate };
}

/** WEB-42 moved to SITE-3: the alias rows of both IDs, the issue in its new project. */
const movedRows = {
  ...issueRows,
  issue: [{ ...rows.issue(ISSUE, WEBSITE, 3), title: 'Fix the login' }],
  issue_alias: [rows.alias(id('aa'), ISSUE, WEB, 42), rows.alias(id('ab'), ISSUE, WEBSITE, 3)],
};

/** The browser is at `path` when the page opens, as after following a link. */
const openAt = (path: string) => window.history.replaceState(null, '', path);
const address = () => `${window.location.pathname}${window.location.search}${window.location.hash}`;

const title = () => screen.getByRole('textbox', { name: 'Title' }) as HTMLTextAreaElement;
const notFound = () => screen.queryByRole('heading', { level: 1, name: 'Not found' });

describe('IssueView: a new assignment (F16)', () => {
  const withMarker = (userId: string, seen = false) => {
    const store = issueStore();
    store.batch((tx) =>
      tx.replaceConfirmed({
        ...issueRows,
        assignment_marker: [
          {
            ...rows.marker(id('e1'), ISSUE),
            user_id: userId,
            assignment_seen_at: seen ? '2026-12-09T09:00:00.000Z' : null,
          },
        ],
      }),
    );
    return store;
  };
  afterEach(cleanup);

  it('queues assignment.mark_seen when the assignee opens the issue, once', () => {
    const { mutate, store } = setup({ store: withMarker(BEN), userId: BEN });
    expect(mutate).toHaveBeenCalledTimes(1);
    expect(mutate).toHaveBeenCalledWith('assignment.mark_seen', { issue_id: ISSUE });
    // A change of the issue while it is open doesn't ask again.
    act(() =>
      store.batch((tx) =>
        tx.putConfirmed('issue', { ...(store.row('issue', ISSUE) as SyncRow<'issue'>), title: 'New title' }),
      ),
    );
    expect(mutate).toHaveBeenCalledTimes(1);
  });

  it('works offline: the mutation is queued', () => {
    const fake = fakeEngine(undefined, OFFLINE);
    setup({ store: withMarker(BEN), userId: BEN, engine: fake.engine });
    expect(fake.mutate).toHaveBeenCalledWith('assignment.mark_seen', { issue_id: ISSUE });
  });

  it('does nothing for a marker that is seen, for another person’s marker, or when the issue has none', () => {
    for (const [store, userId] of [
      [withMarker(BEN, true), BEN],
      [withMarker(BEN), ANA],
      [issueStore(), BEN],
    ] as const) {
      const { mutate } = setup({ store, userId });
      expect(mutate).not.toHaveBeenCalled();
      cleanup();
    }
  });

  it('does nothing while there is no running engine (the copy is read-only until the person is confirmed)', () => {
    const { mutate } = setup({ store: withMarker(BEN), userId: BEN, engine: null });
    expect(mutate).not.toHaveBeenCalled();
  });
});

describe('IssueView', () => {
  beforeEach(() => {
    vi.mocked(toast).mockClear();
    window.history.replaceState(null, '', '/');
  });
  afterEach(() => {
    cleanup();
    resetAnnouncements();
  });

  it('shows the header, the ID, the title and the description of the issue by its ID', () => {
    setup();
    const crumbs = screen.getByRole('navigation', { name: 'Breadcrumb' });
    expect(within(crumbs).getByRole('link', { name: 'Web' }).getAttribute('href')).toContain('/acme/team/');
    expect(within(crumbs).getByRole('link', { name: 'Triage' }).getAttribute('href')).toBe('/acme/project/WEB');
    expect(screen.getByText('WEB-42')).toBeDefined();
    expect(title().value).toBe('Fix the login');
    expect(screen.getByRole('region', { name: 'Description' }).textContent).toContain('Add a description…');
    expect(notFound()).toBeNull();
  });

  it('opens the same issue by its UUID, with WEB-? for one the server has not numbered', () => {
    const store = issueStore();
    store.batch((tx) =>
      tx.replaceConfirmed({ ...issueRows, issue: [{ ...rows.issue(id('d9'), WEB, 0), title: 'Offline' }] }),
    );
    setup({ store, issueRef: id('d9') });
    expect(title().value).toBe('Offline');
    expect(screen.getByText('WEB-?')).toBeDefined();
  });

  describe('address (#114)', () => {
    const movedStore = () => {
      const store = issueStore();
      store.batch((tx) => tx.replaceConfirmed(movedRows));
      return store;
    };
    it('leaves the address of an issue opened by its current ID alone', () => {
      const replace = vi.spyOn(window.history, 'replaceState');
      openAt('/acme/issue/WEB-42');
      replace.mockClear();
      setup();
      expect(replace).not.toHaveBeenCalled();
      replace.mockRestore();
    });

    it('replaces a UUID by the ID', () => {
      openAt(`/acme/issue/${ISSUE}`);
      setup({ issueRef: ISSUE });
      expect(title().value).toBe('Fix the login');
      expect(address()).toBe('/acme/issue/WEB-42');
    });

    it('replaces an old ID by the current one, with the issue showing at once', () => {
      openAt('/acme/issue/WEB-42');
      setup({ store: movedStore(), issueRef: 'WEB-42' });
      expect(title().value).toBe('Fix the login');
      expect(screen.getByText('SITE-3')).toBeDefined();
      expect(address()).toBe('/acme/issue/SITE-3');
    });

    it('keeps the query string and the hash', () => {
      openAt(`/acme/issue/${ISSUE}?from=search#comments`);
      setup({ issueRef: ISSUE });
      expect(address()).toBe('/acme/issue/WEB-42?from=search#comments');
    });

    it('does not touch the history stack: replace, not push', () => {
      openAt(`/acme/issue/${ISSUE}`);
      const length = window.history.length;
      setup({ issueRef: ISSUE });
      expect(window.history.length).toBe(length);
    });

    it('does not redirect an issue the server has not numbered: its address stays the UUID', () => {
      const store = issueStore();
      store.batch((tx) => tx.replaceConfirmed({ ...issueRows, issue: [rows.issue(id('d9'), WEB, 0)] }));
      openAt(`/acme/issue/${id('d9')}`);
      setup({ store, issueRef: id('d9') });
      expect(screen.getByText('WEB-?')).toBeDefined();
      expect(address()).toBe(`/acme/issue/${id('d9')}`);
    });

    it('follows the issue when a pull moves it while it is open', () => {
      openAt('/acme/issue/WEB-42');
      const { store } = setup();
      act(() => store.batch((tx) => tx.replaceConfirmed(movedRows)));
      expect(title().value).toBe('Fix the login');
      expect(address()).toBe('/acme/issue/SITE-3');
    });

    it('keeps the title being typed across the redirect', async () => {
      openAt('/acme/issue/WEB-42');
      const { user, store } = setup();
      await user.click(title());
      await user.type(title(), ' now');
      act(() => store.batch((tx) => tx.replaceConfirmed(movedRows)));
      expect(title().value).toBe('Fix the login now');
    });

    it('is Not found for an old ID of an issue the person cannot see, and never redirects', () => {
      // WEB-42 moved to a private project the person isn't in: the copy has neither the issue nor its aliases.
      const store = issueStore();
      store.batch((tx) => tx.replaceConfirmed({ ...issueRows, issue: [], issue_alias: [] }));
      openAt('/acme/issue/WEB-42');
      const { unmount } = renderNotFound('WEB-42', store);
      expect(screen.getByRole('main').textContent).toBe(notFoundText);
      expect(address()).toBe('/acme/issue/WEB-42');
      unmount();
    });

    it('is Not found for an old ID of a visible issue whose old project the person cannot see', () => {
      // SEC-7 was Security's issue, now in Web; Ana isn't in Security, so the copy has the issue but not the project.
      const store = issueStore();
      store.batch((tx) =>
        tx.replaceConfirmed({
          ...issueRows,
          project: issueRows.project.filter((project) => project.prefix !== 'SEC'),
          issue: [rows.issue(ISSUE, WEB, 42)],
          issue_alias: [rows.alias(id('aa'), ISSUE, WEB, 42)],
        }),
      );
      openAt('/acme/issue/SEC-7');
      const { unmount } = renderNotFound('SEC-7', store);
      expect(screen.getByRole('main').textContent).toBe(notFoundText);
      expect(address()).toBe('/acme/issue/SEC-7');
      unmount();
    });
  });

  it('renders the description as Markdown', () => {
    const store = issueStore();
    store.batch((tx) =>
      tx.replaceConfirmed({
        ...issueRows,
        issue: [{ ...rows.issue(ISSUE, WEB, 42), title: 'Fix the login', description: 'Some **bold** text' }],
      }),
    );
    setup({ store });
    expect(screen.getByRole('region', { name: 'Description' }).querySelector('strong')?.textContent).toBe('bold');
  });

  describe('Not found', () => {
    it('is the same page for an issue that does not exist, an unknown ID and an unknown UUID', () => {
      for (const issueRef of ['WEB-999', 'NOPE-1', id('d8')]) {
        const { unmount } = renderNotFound(issueRef);
        expect(notFound()).not.toBeNull();
        expect(screen.getByRole('main').textContent).toBe(notFoundText);
        unmount();
      }
    });

    it('is the same page for an issue the copy does not hold (no access)', () => {
      // The server sends only what the person may see: a private issue is simply not in the copy.
      const store = issueStore();
      store.batch((tx) => tx.replaceConfirmed({ ...issueRows, issue: [rows.issue(ISSUE, WEB, 42)] }));
      const { unmount } = renderNotFound('SEC-7', store);
      expect(screen.getByRole('main').textContent).toBe(notFoundText);
      unmount();
    });

    it('shows the skeleton, not Not found, until the copy has had its first pull', () => {
      setup({ store: emptyStore(), engine: null, issueRef: 'WEB-1' });
      expect(notFound()).toBeNull();
      expect(document.querySelector('[aria-busy="true"]')).not.toBeNull();
    });

    it('takes over when a pull removes the issue being looked at', () => {
      const { store } = setup();
      expect(notFound()).toBeNull();
      act(() => store.batch((tx) => tx.replaceConfirmed({ ...issueRows, issue: [] })));
      expect(notFound()).not.toBeNull();
    });
  });

  describe('title', () => {
    it('saves on Enter', async () => {
      const { user, mutate } = setup();
      await user.clear(title());
      await user.type(title(), 'Fix sign-in{Enter}');
      expect(mutate).toHaveBeenCalledWith('issue.set_title', { issue_id: ISSUE, title: 'Fix sign-in' });
      expect(document.activeElement).not.toBe(title());
    });

    it.each(['{Enter}', '{Escape}'])('keeps focus on the title’s heading after %s, and Tab goes on', async (key) => {
      const { user } = setup();
      await user.type(title(), key);
      const heading = screen.getByRole('heading', { level: 1 });
      expect(document.activeElement).toBe(heading);
      await user.tab();
      expect(document.activeElement).not.toBe(title());
      expect(document.activeElement).not.toBe(document.body);
      // Back into the field from there: it is in the tab order again.
      await user.tab({ shift: true });
      expect(document.activeElement).toBe(title());
    });

    it('saves when focus leaves the field', async () => {
      const { user, mutate } = setup();
      await user.type(title(), '!');
      await user.tab();
      expect(mutate).toHaveBeenCalledWith('issue.set_title', { issue_id: ISSUE, title: 'Fix the login!' });
    });

    it('restores the title on Esc and sends nothing', async () => {
      const { user, mutate } = setup();
      await user.type(title(), ' more{Escape}');
      expect(title().value).toBe('Fix the login');
      expect(mutate).not.toHaveBeenCalled();
      expect(document.activeElement).not.toBe(title());
    });

    it('does not save an empty title and puts the old one back', async () => {
      const { user, mutate } = setup();
      await user.clear(title());
      await user.keyboard('{Enter}');
      expect(mutate).not.toHaveBeenCalled();
      expect(title().value).toBe('Fix the login');
    });

    it('says why a title that is too long is not saved', async () => {
      const { user, mutate } = setup();
      await user.clear(title());
      fireEvent.change(title(), { target: { value: 'x'.repeat(300) } });
      await user.keyboard('{Enter}');
      expect(mutate).not.toHaveBeenCalled();
      expect(toast).toHaveBeenCalledWith(expect.stringContaining('can’t be longer than'));
      expect(title().value).toBe('Fix the login');
    });

    it('sends nothing when the title did not change', async () => {
      const { user, mutate } = setup();
      await user.click(title());
      await user.tab();
      expect(mutate).not.toHaveBeenCalled();
    });

    it('is read-only while sync cannot take a change', () => {
      setup({ engine: null });
      expect(title().readOnly).toBe(true);
    });
  });

  describe('properties', () => {
    it('lists the seven properties with their values', () => {
      setup();
      const list = screen.getByRole('region', { name: 'Properties' });
      const names = within(list)
        .getAllByRole('term')
        .map((term) => term.textContent);
      expect(names).toEqual(['Status', 'Priority', 'Created by', 'Assignee', 'Labels', 'Project', 'Due date']);
      expect(within(list).getByRole('button', { name: 'Status: Todo' })).toBeDefined();
      expect(within(list).getByRole('button', { name: 'Priority: Medium' })).toBeDefined();
      expect(within(list).getByRole('button', { name: 'Assignee: Ben' })).toBeDefined();
      expect(within(list).getByRole('button', { name: 'Labels: Bug' })).toBeDefined();
      expect(within(list).getByRole('link', { name: 'Triage' })).toBeDefined();
      expect(within(list).getByText('Ana')).toBeDefined();
    });

    it('does not make Created by a button', () => {
      setup();
      expect(screen.queryByRole('button', { name: /Created by/ })).toBeNull();
    });

    it.each([
      ['s', 'Change status'],
      ['p', 'Change priority'],
      ['a', 'Assign to'],
      ['l', 'Labels'],
    ])('opens the picker with %s', async (key, name) => {
      const { user } = setup();
      await user.keyboard(key);
      expect(await screen.findByRole('listbox', { name: new RegExp(name, 'i') })).toBeDefined();
    });

    it('opens each picker with the mouse and changes the value', async () => {
      const { user, mutate } = setup();
      await user.click(screen.getByRole('button', { name: 'Status: Todo' }));
      await user.click(await screen.findByRole('option', { name: 'Done' }));
      expect(mutate).toHaveBeenCalledWith('issue.set_status', { issue_id: ISSUE, status: 'done' });
      await user.click(screen.getByRole('button', { name: 'Priority: Medium' }));
      await user.click(await screen.findByRole('option', { name: 'Urgent' }));
      expect(mutate).toHaveBeenCalledWith('issue.set_priority', { issue_id: ISSUE, priority: 'urgent' });
    });

    it('assigns to you with I, without opening a picker', async () => {
      const { user, mutate } = setup();
      await user.keyboard('i');
      expect(mutate).toHaveBeenCalledWith('issue.set_assignee', { issue_id: ISSUE, assignee_id: ANA });
      expect(screen.queryByRole('listbox')).toBeNull();
    });

    it('does nothing on I when the issue is already yours', async () => {
      const { user, mutate } = setup({ userId: BEN });
      await user.keyboard('i');
      expect(mutate).not.toHaveBeenCalled();
    });

    it('does not bind the keys while typing in the title', async () => {
      const { user } = setup();
      await user.click(title());
      await user.keyboard('s');
      expect(screen.queryByRole('listbox')).toBeNull();
      expect(title().value).toBe('Fix the logins');
    });

    it('sets and clears the due date with the date input', async () => {
      const { user, mutate } = setup();
      await typeDay(user, screen.getByRole('combobox', { name: 'Due date' }), 'December 24, 2026');
      expect(mutate).toHaveBeenLastCalledWith('issue.set_due_date', { issue_id: ISSUE, due_date: '2026-12-24' });
    });

    it('sends a due date only once the year has four digits', async () => {
      const { user, mutate } = setup();
      const input = screen.getByRole('combobox', { name: 'Due date' });
      await typeDay(user, input, 'December 24, 202');
      expect(mutate).not.toHaveBeenCalled();
      await typeDay(user, input, 'December 24, 2027');
      expect(mutate).toHaveBeenCalledExactlyOnceWith('issue.set_due_date', { issue_id: ISSUE, due_date: '2027-12-24' });
    });

    it('keeps the saved due date when what was typed is no date, and says how to type one', async () => {
      const store = issueStore();
      store.batch((tx) =>
        tx.replaceConfirmed({
          ...issueRows,
          issue: [{ ...rows.issue(ISSUE, WEB, 42), title: 'Fix the login', due_date: '2026-12-24' }],
        }),
      );
      const { user, mutate } = setup({ store });
      const input = screen.getByRole('combobox', { name: 'Due date' }) as HTMLInputElement;
      for (const text of ['31.12.2026', 'December']) {
        await typeDay(user, input, text);
        expect(input.value).toBe('December 24, 2026');
      }
      expect(mutate).not.toHaveBeenCalled();
      expect(toast).toHaveBeenCalledWith('Type the due date like "March 31, 2027".');
      // Emptying the field is what clears it.
      await typeDay(user, input, '');
      expect(mutate).toHaveBeenCalledExactlyOnceWith('issue.set_due_date', { issue_id: ISSUE, due_date: null });
    });

    it('clears the due date by sending null', async () => {
      const store = issueStore();
      store.batch((tx) =>
        tx.replaceConfirmed({
          ...issueRows,
          issue: [{ ...rows.issue(ISSUE, WEB, 42), title: 'Fix the login', due_date: '2026-12-24' }],
        }),
      );
      const { user, mutate } = setup({ store });
      await user.click(screen.getByRole('button', { name: 'Clear due date' }));
      expect(mutate).toHaveBeenCalledWith('issue.set_due_date', { issue_id: ISSUE, due_date: null });
    });

    describe('announcements', () => {
      const properties = () => within(screen.getByRole('region', { name: 'Properties' }));
      const announced = () => properties().getAllByRole('status')[0]?.textContent;
      const pull = (store: Store, change: Partial<SyncRow<'issue'>>) =>
        act(() =>
          store.batch((tx) =>
            tx.replaceConfirmed({
              ...issueRows,
              issue: [
                {
                  ...rows.issue(ISSUE, WEB, 42),
                  title: 'Fix the login',
                  assignee_id: id('a2'),
                  priority: 'medium',
                  ...change,
                },
              ],
            }),
          ),
        );

      it('says nothing when the page opens', () => {
        setup();
        expect(announced()).toBe('');
      });

      it('says politely what a pull changed', () => {
        const { store } = setup();
        expect(properties().getAllByRole('status')[0]?.getAttribute('aria-live')).toBe('polite');
        pull(store, { status: 'done' });
        expect(announced()).toBe('Status changed to Done');
        pull(store, { status: 'done', priority: 'urgent', assignee_id: null });
        expect(announced()).toBe('Priority changed to Urgent. Assignee changed to Unassigned');
      });

      it('leaves your own change to the shell announcer, so it is not said twice', () => {
        const { store } = setup();
        noteOwnChange(ISSUE);
        pull(store, { status: 'done' });
        expect(announced()).toBe('');
      });
    });

    it('works offline: the pickers stay enabled and queue', () => {
      setup({ engine: fakeEngine(undefined, OFFLINE).engine });
      expect((screen.getByRole('button', { name: 'Status: Todo' }) as HTMLButtonElement).disabled).toBe(false);
    });

    it('disables the properties while sync cannot take a change', () => {
      setup({ engine: null });
      expect((screen.getByRole('button', { name: 'Status: Todo' }) as HTMLButtonElement).disabled).toBe(true);
      expect((screen.getByRole('combobox', { name: 'Due date' }) as HTMLInputElement).disabled).toBe(true);
    });
  });

  describe('"⋯" menu', () => {
    it('is named More and has Copy issue ID, Copy link and Copy prompt', async () => {
      const { user } = setup();
      await user.click(screen.getByRole('button', { name: 'More' }));
      await user.click(await screen.findByRole('menuitem', { name: /Copy issue ID/ }));
      expect(await navigator.clipboard.readText()).toBe('WEB-42');
      await user.click(screen.getByRole('button', { name: 'More' }));
      await user.click(await screen.findByRole('menuitem', { name: /Copy link/ }));
      expect(await navigator.clipboard.readText()).toBe(`${window.location.origin}/acme/issue/WEB-42`);
      expect(toast).toHaveBeenCalledWith('Link copied');
      await user.click(screen.getByRole('button', { name: 'More' }));
      await user.click(await screen.findByRole('menuitem', { name: /Copy prompt/ }));
      expect(await navigator.clipboard.readText()).toContain('# WEB-42: Fix the login');
      expect(toast).toHaveBeenCalledWith('Prompt copied');
    });

    it('has a Copy prompt button in the header row', async () => {
      const { user } = setup();
      await user.click(screen.getByRole('button', { name: 'Copy prompt' }));
      const prompt = await navigator.clipboard.readText();
      expect(prompt).toContain('# WEB-42: Fix the login');
      expect(prompt).toContain(`- Link: ${window.location.origin}/acme/issue/WEB-42`);
      expect(toast).toHaveBeenCalledWith('Prompt copied');
    });

    it('works offline, from the local copy', async () => {
      const { user } = setup({ engine: fakeEngine(undefined, OFFLINE).engine });
      await user.click(screen.getByRole('button', { name: 'Copy prompt' }));
      expect(toast).toHaveBeenCalledWith('Prompt copied');
    });

    it('says so when the browser blocks the clipboard, with the warning kind of toast', async () => {
      const { user } = setup();
      vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new DOMException('denied', 'NotAllowedError'));
      await user.click(screen.getByRole('button', { name: 'Copy prompt' }));
      expect(toast).toHaveBeenCalledWith('Couldn’t copy. Allow clipboard access and try again.', { kind: 'rollback' });
      expect(toast).not.toHaveBeenCalledWith('Prompt copied');
      vi.restoreAllMocks();
    });

    it('cannot copy the ID of an issue the server has not numbered, but can copy its link', async () => {
      const store = issueStore();
      store.batch((tx) => tx.replaceConfirmed({ ...issueRows, issue: [rows.issue(id('d9'), WEB, 0)] }));
      const { user } = setup({ store, issueRef: id('d9') });
      await user.click(screen.getByRole('button', { name: 'More' }));
      expect((await screen.findByRole('menuitem', { name: /Copy issue ID/ })).getAttribute('aria-disabled')).toBe(
        'true',
      );
      await user.click(await screen.findByRole('menuitem', { name: /Copy link/ }));
      expect(await navigator.clipboard.readText()).toBe(`${window.location.origin}/acme/issue/${id('d9')}`);
    });

    it('moves the issue to a project from the Move to project submenu, then shows the new ID and address (F14)', async () => {
      openAt('/acme/issue/WEB-42');
      const { user, store, mutate } = setup();
      await user.click(screen.getByRole('button', { name: 'More' }));
      const move = await screen.findByRole('menuitem', { name: 'Move to project' });
      move.focus();
      await user.keyboard('{ArrowRight}');
      const website = await screen.findByRole('menuitem', { name: 'Website' });
      await waitFor(() => expect(document.activeElement).not.toBe(move));
      expect(website).toBeTruthy();
      await user.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}{Enter}');
      const dialog = await screen.findByRole('dialog', { name: 'Move WEB-42 to Website?' });
      expect(mutate).not.toHaveBeenCalled();
      await user.click(within(dialog).getByRole('button', { name: 'Move issue' }));
      expect(mutate).toHaveBeenCalledWith('issue.move', { issue_id: ISSUE, project_id: WEBSITE });
      // The server numbers it; the pull brings the row and the header and the address follow (#114).
      expect(screen.getByText('WEB-42')).toBeDefined();
      act(() => store.batch((tx) => tx.replaceConfirmed(movedRows)));
      expect(screen.getByText('SITE-3')).toBeDefined();
      expect(address()).toBe('/acme/issue/SITE-3');
    });

    it('has Move to project disabled offline with the reason', async () => {
      const { user, mutate } = setup({ engine: fakeEngine(undefined, OFFLINE).engine });
      await user.click(screen.getByRole('button', { name: 'More' }));
      const item = await screen.findByRole('menuitem', { name: 'Move to project' });
      expect(item.getAttribute('aria-disabled')).toBe('true');
      expect(description(item)).toBe('Needs a connection');
      expect(mutate).not.toHaveBeenCalled();
    });
  });
});

const notFoundText = "Not foundThis page doesn't exist, or you don't have access to it.Go to My issues";

function emptyStore(): Store {
  const store = issueStore();
  store.batch((tx) => tx.replaceConfirmed({}));
  return store;
}

function renderNotFound(issueRef: string, store: Store = issueStore()) {
  return render(
    <StoreProvider store={store}>
      <SyncIdentityProvider value={{ userId: ANA, workspaceId: WORKSPACE }}>
        <SyncEngineProvider value={fakeEngine(undefined, IDLE).engine}>
          <IssueView workspace="acme" issueRef={issueRef} />
        </SyncEngineProvider>
      </SyncIdentityProvider>
    </StoreProvider>,
  );
}
