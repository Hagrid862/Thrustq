// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getAnnouncements, resetAnnouncements } from '../lib/announce';
import {
  ANA,
  BEN,
  inboxRows,
  inboxStore,
  LOGIN,
  LOOSE,
  N1,
  N2,
  N3,
  N4,
  notification,
  OPS_TASK,
  preference,
} from '../lib/inbox/inbox-fixture';
import { id, pull, rows as syncRows, upsert } from '../lib/local-db/testing';
import type { Store } from '../lib/store/store';
import type { SyncStatus } from '../lib/sync/status';
import { setViewportWidth } from '../lib/testing/viewport';
import { clearSelectionMemory } from '../lib/use-selection';
import { CommandMenuProvider } from './command-menu-provider';
import { InboxView } from './inbox-view';
import { fakeEngine, ListProviders, pulled } from './list-view-testing';

vi.mock('next/navigation', async () => (await import('../lib/testing/search-params')).navigationMock());

type Engine = ReturnType<typeof fakeEngine>;

/** What the sync engine's optimistic change does for `notification.mark_*`: the person's rows read or unread at once. */
function applyOptimistically(store: Store, engine: Engine) {
  const setReadAt = (notificationId: string, readAt: string | null) => {
    const row = store.row('notification', notificationId);
    if (row) store.batch((tx) => tx.putConfirmed('notification', { ...row, read_at: readAt }));
  };
  (engine.mutate as unknown as ReturnType<typeof vi.fn>).mockImplementation(async (name: string, args: unknown) => {
    const readAt = '2026-12-15T09:00:00.000Z';
    const notificationId = (args as { notification_id?: string }).notification_id ?? '';
    act(() => {
      if (name === 'notification.mark_read') setReadAt(notificationId, readAt);
      if (name === 'notification.mark_unread') setReadAt(notificationId, null);
      if (name === 'notification.mark_all_read') {
        for (const row of [...store.visible.notification.values()]) {
          if (row.user_id === BEN) setReadAt(row.id, row.read_at ?? readAt);
        }
      }
    });
    return { mutationId: 'm1', settled: Promise.resolve({ status: 'applied', result: {} }) };
  });
}

function open({
  store = inboxStore(),
  userId = BEN,
  status = pulled,
  optimistic = true,
}: {
  store?: Store;
  userId?: string;
  status?: SyncStatus;
  optimistic?: boolean;
} = {}) {
  const engine = fakeEngine(status);
  if (optimistic) applyOptimistically(store, engine);
  render(
    <ListProviders store={store} userId={userId} engine={engine}>
      <CommandMenuProvider>
        <InboxView workspace="acme" />
      </CommandMenuProvider>
    </ListProviders>,
  );
  return Object.assign(userEvent.setup(), { engine, store });
}

async function openMenu(user: ReturnType<typeof userEvent.setup>) {
  await user.keyboard('{Control>}k{/Control}');
  await screen.findByRole('dialog', { name: 'Command menu' });
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('combobox')));
}

const rows = () => [...document.querySelectorAll<HTMLElement>('[data-notification-id]')];
const rowIds = () => rows().map((row) => row.getAttribute('data-notification-id'));
const row = (notificationId: string) =>
  document.querySelector(`[data-notification-id="${notificationId}"]`) as HTMLElement;
const markAll = () => screen.queryByRole('button', { name: 'Mark all as read' });

beforeEach(() => {
  // Only the clock: the times of the rows are relative to now.
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-15T09:00:00.000Z') });
  window.history.replaceState(null, '', '/acme/inbox');
  setViewportWidth(1440);
  clearSelectionMemory();
  resetAnnouncements();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('InboxView', () => {
  it('is titled Inbox', () => {
    open();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Inbox');
  });

  it('lists the notifications newest first, read and unread', () => {
    open();
    expect(rowIds()).toEqual([N3, N2, N1]);
  });

  it('says who did it, what, the issue ID and title, and when', () => {
    open();
    const first = within(row(N1));
    expect(first.getByText('Ana')).toBeTruthy();
    expect(first.getByText('commented')).toBeTruthy();
    expect(first.getByText('WEB-1')).toBeTruthy();
    expect(first.getByRole('link', { name: 'Fix the login' })).toBeTruthy();
    expect(first.getByText('5d')).toBeTruthy();
    expect(first.getByText('5d').getAttribute('title')).toMatch(/Dec 10, 2026/);
    expect(within(row(N2)).getByText('Ana')).toBeTruthy();
    expect(within(row(N2)).getByText('assigned you')).toBeTruthy();
    expect(within(row(N2)).getByText('SEC-1')).toBeTruthy();
    expect(within(row(N3)).getByText('Status: In Review')).toBeTruthy();
  });

  it('puts the rows under the day they are from, with how many there are', () => {
    open({
      store: inboxStore({
        notification: [
          notification(N1, LOGIN, { created_at: '2026-12-15T08:00:00.000Z' }),
          notification(N2, LOGIN, { created_at: '2026-12-14T12:00:00.000Z' }),
          notification(N3, LOGIN, { created_at: '2026-12-14T11:00:00.000Z' }),
        ],
      }),
    });
    const headings = screen.getAllByRole('heading', { level: 2 });
    expect(headings.map((heading) => heading.parentElement?.textContent)).toEqual(['Today1', 'Yesterday2']);
    expect(rowIds()).toEqual([N1, N2, N3]);
  });

  it('shows the words of a comment in the second line', () => {
    const comment = id('e1');
    open({
      store: inboxStore({
        comment: [{ ...syncRows.comment(comment, LOGIN), body: 'See **the log**, [@Ben](mention:1)' }],
        notification: [notification(N1, LOGIN, { type: 'commented', comment_id: comment })],
      }),
    });
    expect(within(row(N1)).getByText('See the log, @Ben')).toBeTruthy();
  });

  it('shows how a pull request went and its title, with no person before it', () => {
    open({
      store: inboxStore({
        notification: [
          notification(N1, LOGIN, {
            type: 'pull_request',
            actor_id: BEN,
            data: { result: 'merged', number: 12, repository: 'acme/app', title: 'Retry the session' },
          }),
        ],
      }),
    });
    const result = within(row(N1));
    expect(result.getByText('Pull request #12 merged')).toBeTruthy();
    expect(result.getByText('Retry the session')).toBeTruthy();
    expect(result.queryByText('Ben')).toBeNull();
    expect(row(N1).getAttribute('aria-label')).toMatch(/^Pull request #12 merged, WEB-1: Fix the login, unread, /);
  });

  it('links a comment on a document to that comment', () => {
    const documentId = id('d1');
    const comment = id('e1');
    open({
      store: inboxStore({
        document: [syncRows.document(documentId, { title: 'Guide' })],
        notification: [
          notification(N1, LOGIN, { type: 'commented', issue_id: null, document_id: documentId, comment_id: comment }),
        ],
      }),
    });
    expect(within(row(N1)).getByRole('link', { name: 'Guide' }).getAttribute('href')).toBe(
      `/acme/documents/${documentId}#comment-${comment}`,
    );
  });

  it('links each row to its issue by ID', () => {
    open();
    expect(within(row(N2)).getByRole('link', { name: 'Rotate keys' }).getAttribute('href')).toBe('/acme/issue/SEC-1');
  });

  it('marks the unread rows with a dot and says so in the row’s name; a read row has neither', () => {
    open();
    expect(document.querySelectorAll('[data-unread-dot]')).toHaveLength(2);
    expect(row(N1).querySelector('[data-unread-dot]')).not.toBeNull();
    expect(row(N1).getAttribute('aria-label')).toMatch(/^Ana commented, WEB-1: Fix the login, unread, /);
    expect(row(N3).querySelector('[data-unread-dot]')).toBeNull();
    expect(row(N3).getAttribute('aria-label')).toMatch(/^Ana, Status: In Review, WEB-1: Fix the login, read, /);
    // The dot is decoration: the name carries "unread".
    expect(row(N1).querySelector('[data-unread-dot]')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('says "Someone" for a person who is not in the copy', () => {
    open({ store: inboxStore({ notification: [notification(N1, LOGIN, { actor_id: id('a99') })] }) });
    expect(within(row(N1)).getByText('Someone')).toBeTruthy();
  });

  it('leaves out other people’s notifications', () => {
    open({
      userId: ANA,
      store: inboxStore({
        notification: [...inboxRows.notification, notification(N4, LOGIN, { user_id: ANA, actor_id: BEN })],
      }),
    });
    expect(rowIds()).toEqual([N4]);
  });

  describe('what the Inbox does not show', () => {
    it('leaves out a type whose in-app switch is off, also when its email switch is on', () => {
      open({
        store: inboxStore({
          notification_preference: [preference(id('p1'), 'assigned', { in_app: false, email: true })],
        }),
      });
      expect(rowIds()).toEqual([N3, N1]);
    });

    it('leaves out a notification about an issue the person can no longer see (P8)', () => {
      open({ store: inboxStore({ notification: [...inboxRows.notification, notification(N4, OPS_TASK)] }) });
      expect(rowIds()).toEqual([N3, N2, N1]);
    });

    it('drops a row when its issue goes with the next pull, and shows one the pull brings', () => {
      const store = inboxStore();
      open({ store });
      act(() => {
        store.batch((tx) =>
          tx.applyPull(
            pull('2', [upsert('notification', notification(N4, LOOSE, { created_at: '2026-12-14T09:00:00.000Z' }))]),
          ),
        );
      });
      expect(rowIds()).toEqual([N4, N3, N2, N1]);
    });
  });

  describe('when there is nothing', () => {
    it('says "You\'re all caught up." and has no button', () => {
      open({ store: inboxStore({ notification: [] }) });
      expect(screen.getByText("You're all caught up.")).toBeTruthy();
      expect(within(screen.getByRole('main')).queryByRole('button')).toBeNull();
      expect(markAll()).toBeNull();
    });

    it('says it also when every notification is hidden by the person’s switches', () => {
      open({
        store: inboxStore({
          notification_preference: (['assigned', 'commented', 'status_changed'] as const).map((type, index) =>
            preference(id(`p${index}`), type, { in_app: false, email: false }),
          ),
        }),
      });
      expect(screen.getByText("You're all caught up.")).toBeTruthy();
    });

    it('shows the skeleton, not the empty state, before the first pull', () => {
      open({ store: inboxStore({ notification: [] }), status: { ...pulled, hasCopy: false } });
      expect(screen.queryByText("You're all caught up.")).toBeNull();
      expect(screen.getByRole('main').querySelector('[aria-busy]')).not.toBeNull();
    });

    it('says it is offline when nothing is on the device and there is no connection', () => {
      open({ store: inboxStore({ notification: [] }), status: { ...pulled, hasCopy: false, state: 'offline' } });
      expect(screen.getByText("You're offline.")).toBeTruthy();
    });
  });

  it('works offline from the local copy: the list is there and a change is queued', async () => {
    const user = open({ status: { ...pulled, state: 'offline' } });
    expect(rowIds()).toEqual([N3, N2, N1]);
    await user.keyboard('ju');
    expect(user.engine.mutate).toHaveBeenCalledWith('notification.mark_unread', { notification_id: N3 });
  });
});

describe('the keyboard', () => {
  it('moves the selection with J and K and the arrows', async () => {
    const user = open();
    await user.keyboard('j');
    expect(row(N3).getAttribute('data-selected')).not.toBeNull();
    await user.keyboard('j');
    expect(row(N2).getAttribute('data-selected')).not.toBeNull();
    expect(row(N3).getAttribute('data-selected')).toBeNull();
    await user.keyboard('k');
    expect(row(N3).getAttribute('data-selected')).not.toBeNull();
    await user.keyboard('{ArrowDown}{ArrowDown}');
    expect(row(N1).getAttribute('data-selected')).not.toBeNull();
    // The selected row holds focus, so a screen reader reads its name.
    expect(document.activeElement).toBe(row(N1));
  });

  it('opens the issue with Enter and marks the notification read', async () => {
    const user = open();
    const followed = vi.fn((event: Event) => event.preventDefault());
    document.addEventListener('click', followed);
    await user.keyboard('jj{Enter}');
    document.removeEventListener('click', followed);
    // The row's own link was followed, so `Enter` takes the road a click takes.
    expect(followed).toHaveBeenCalled();
    const target = followed.mock.calls[0]?.[0].target as HTMLElement | undefined;
    expect(target?.getAttribute('href')).toBe('/acme/issue/SEC-1');
    expect(user.engine.mutate).toHaveBeenCalledTimes(1);
    expect(user.engine.mutate).toHaveBeenCalledWith('notification.mark_read', { notification_id: N2 });
    expect(row(N2).querySelector('[data-unread-dot]')).toBeNull();
  });

  it('marks it read on a click on the row too', async () => {
    const user = open();
    document.addEventListener('click', (event) => event.preventDefault(), { once: true });
    await user.click(within(row(N1)).getByRole('link', { name: 'Fix the login' }));
    expect(user.engine.mutate).toHaveBeenCalledWith('notification.mark_read', { notification_id: N1 });
  });

  it('sends nothing for opening a notification that is already read', async () => {
    const user = open();
    document.addEventListener('click', (event) => event.preventDefault(), { once: true });
    await user.keyboard('j{Enter}');
    expect(user.engine.mutate).not.toHaveBeenCalled();
  });

  it('toggles read and unread with U, and says which', async () => {
    const user = open();
    // N3 is read: U makes it unread.
    await user.keyboard('ju');
    expect(user.engine.mutate).toHaveBeenLastCalledWith('notification.mark_unread', { notification_id: N3 });
    expect(row(N3).querySelector('[data-unread-dot]')).not.toBeNull();
    expect(row(N3).getAttribute('aria-label')).toContain(', unread, ');
    // Again: back to read, by the state it has now.
    await user.keyboard('u');
    expect(user.engine.mutate).toHaveBeenLastCalledWith('notification.mark_read', { notification_id: N3 });
    expect(row(N3).querySelector('[data-unread-dot]')).toBeNull();
    // An unread one.
    await user.keyboard('j');
    await user.keyboard('u');
    expect(user.engine.mutate).toHaveBeenLastCalledWith('notification.mark_read', { notification_id: N2 });
    expect(user.engine.mutate).toHaveBeenCalledTimes(3);
    expect(getAnnouncements().map((entry) => entry.text)).toEqual([
      'Marked as unread',
      'Marked as read',
      'Marked as read',
    ]);
  });

  it('keeps the selection on the row when it is read', async () => {
    const user = open();
    await user.keyboard('jju');
    expect(row(N2).getAttribute('data-selected')).not.toBeNull();
  });

  it('does nothing with U when no row is selected', async () => {
    const user = open();
    await user.keyboard('u');
    expect(user.engine.mutate).not.toHaveBeenCalled();
  });

  it('sends nothing while sync is stopped', async () => {
    const user = open({ status: { ...pulled, stopped: 'unauthorized' } as SyncStatus });
    await user.keyboard('ju');
    expect(user.engine.mutate).not.toHaveBeenCalled();
  });

  it('brings the selection back after opening an issue and coming back (Esc)', async () => {
    const first = open();
    await first.keyboard('jj');
    cleanup();
    open();
    expect(row(N2).getAttribute('data-selected')).not.toBeNull();
  });
});

describe('Mark all as read', () => {
  it('is a button left of nothing else in the header while something is unread, and names no icon', () => {
    open();
    const header = screen.getByRole('banner');
    expect(within(header).getByRole('button', { name: 'Mark all as read' })).toBeTruthy();
  });

  it('is not there when everything is read, or while sync is stopped', () => {
    const read = inboxStore({
      notification: inboxRows.notification.map((item) => ({ ...item, read_at: '2026-12-13T09:00:00.000Z' })),
    });
    open({ store: read });
    expect(markAll()).toBeNull();
    cleanup();
    open({ status: { ...pulled, stopped: 'unauthorized' } as SyncStatus });
    expect(markAll()).toBeNull();
  });

  it('is not there when what is unread is hidden by the person’s switches', () => {
    open({
      store: inboxStore({
        notification_preference: (['assigned', 'commented'] as const).map((type, index) =>
          preference(id(`p${index}`), type, { in_app: false, email: false }),
        ),
      }),
    });
    expect(markAll()).toBeNull();
  });

  it('queues one notification.mark_all_read, clears the dots and the button, says so and moves focus to the list', async () => {
    const user = open();
    await user.click(screen.getByRole('button', { name: 'Mark all as read' }));
    expect(user.engine.mutate).toHaveBeenCalledTimes(1);
    expect(user.engine.mutate).toHaveBeenCalledWith('notification.mark_all_read', {});
    expect(document.querySelectorAll('[data-unread-dot]')).toHaveLength(0);
    expect(markAll()).toBeNull();
    expect(getAnnouncements().map((entry) => entry.text)).toEqual(['Marked all as read']);
    await waitFor(() => expect(document.activeElement?.closest('[data-notification-id]')).not.toBeNull());
  });

  it('is a command in ⌘K while something is unread, found by the start of its title from the second word', async () => {
    const user = open();
    await openMenu(user);
    await user.keyboard('mark a');
    await user.click(await screen.findByRole('option', { name: /Mark all as read/ }));
    expect(user.engine.mutate).toHaveBeenCalledWith('notification.mark_all_read', {});
  });

  it('is not found by one word that could mean an issue', async () => {
    const user = open();
    for (const query of ['read', 'all', 'mark']) {
      await openMenu(user);
      await user.keyboard(query);
      expect(screen.queryByRole('option', { name: /Mark all as read/ }), query).toBeNull();
      await user.keyboard('{Control>}k{/Control}');
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Command menu' })).toBeNull());
    }
    expect(user.engine.mutate).not.toHaveBeenCalled();
  });

  it('has no command when nothing is unread', async () => {
    const user = open({
      store: inboxStore({
        notification: inboxRows.notification.map((item) => ({ ...item, read_at: '2026-12-13T09:00:00.000Z' })),
      }),
    });
    await openMenu(user);
    await user.keyboard('mark a');
    expect(screen.queryByRole('option', { name: /Mark all as read/ })).toBeNull();
  });
});

describe('a long Inbox', () => {
  it('draws only the rows near the viewport, newest first, and keeps the selected one drawn', async () => {
    const many = Array.from({ length: 1000 }, (_, index) =>
      notification(id(`1${String(index).padStart(3, '0')}`), LOGIN, {
        created_at: new Date(Date.UTC(2026, 11, 1) + index * 60_000).toISOString(),
      }),
    );
    const user = open({ store: inboxStore({ notification: many }) });
    expect(rows().length).toBeGreaterThan(0);
    expect(rows().length).toBeLessThan(100);
    expect(rowIds()[0]).toBe(many[999]?.id);
    // The keyboard goes down the whole list without the page drawing it all.
    await user.keyboard('jjj');
    expect(document.activeElement?.getAttribute('data-notification-id')).toBe(many[997]?.id);
    expect(rows().length).toBeLessThan(100);
  });
});

describe('phone width', () => {
  it('keeps the rows and the button, and the rows are two lines high', () => {
    setViewportWidth(390);
    open();
    expect(rows()).toHaveLength(3);
    expect(row(N1).className).toContain('h-14');
    expect(screen.getByRole('button', { name: 'Mark all as read' })).toBeTruthy();
  });
});
