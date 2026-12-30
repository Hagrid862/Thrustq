// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetAnnouncements } from '../lib/announce';
import { BEN, inboxStore, KEYS, LOGIN, N1, N2, N3, notification } from '../lib/inbox/inbox-fixture';
import { setViewportWidth } from '../lib/testing/viewport';
import { clearSelectionMemory } from '../lib/use-selection';
import { CommandMenuProvider } from './command-menu-provider';
import { InboxView } from './inbox-view';
import { fakeEngine, ListProviders, pulled } from './list-view-testing';

vi.mock('next/navigation', async () => (await import('../lib/testing/search-params')).navigationMock());

// #704: snooze and delete in the Inbox, by key, context menu, header menu and `⌘K`.

const NOW = new Date(2026, 11, 15, 10, 0);

function open(store = inboxStore()) {
  const engine = fakeEngine(pulled);
  render(
    <ListProviders store={store} userId={BEN} engine={engine}>
      <CommandMenuProvider>
        <InboxView workspace="acme" />
      </CommandMenuProvider>
    </ListProviders>,
  );
  const calls = () =>
    (engine.mutate as unknown as ReturnType<typeof vi.fn>).mock.calls.map(([name, args]) => [name, args]);
  return Object.assign(userEvent.setup(), { calls, store });
}

const row = (notificationId: string) =>
  document.querySelector(`[data-notification-id="${notificationId}"]`) as HTMLElement | null;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
  window.history.replaceState(null, '', '/acme/inbox');
  setViewportWidth(1440);
  clearSelectionMemory();
  resetAnnouncements();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('snooze and delete in the Inbox (#704)', () => {
  it('asks for a time on H and snoozes the selected notification until it', async () => {
    const user = open();
    await user.keyboard('jh');
    const dialog = await screen.findByRole('dialog', { name: 'Snooze until' });
    await user.click(within(dialog).getByRole('button', { name: /Tomorrow/ }));
    expect(user.calls()).toEqual([
      ['notification.snooze', { notification_id: N3, until: new Date(2026, 11, 16, 9).toISOString() }],
    ]);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Snooze until' })).toBeNull());
  });

  it('takes a day and time of the person’s own, and refuses one that has passed', async () => {
    const user = open();
    await user.keyboard('jh');
    const dialog = await screen.findByRole('dialog', { name: 'Snooze until' });
    const date = within(dialog).getByRole('combobox', { name: 'Date' });
    const time = within(dialog).getByLabelText('Time');
    const set = within(dialog).getByRole('button', { name: 'Set' });
    // The morning of a day that has passed: nothing to set.
    await user.type(date, 'December 14, 2026');
    await user.click(set);
    expect(user.calls()).toEqual([]);
    await user.clear(date);
    await user.type(date, 'December 20, 2026');
    await user.clear(time);
    await user.type(time, '08:30');
    await user.click(set);
    expect(user.calls()).toEqual([
      ['notification.snooze', { notification_id: N3, until: new Date(2026, 11, 20, 8, 30).toISOString() }],
    ]);
  });

  it('deletes the selected notification on Backspace', async () => {
    const user = open();
    await user.keyboard('jj{Backspace}');
    expect(user.calls()).toEqual([['notification.delete', { notification_id: N2 }]]);
  });

  it('offers snooze and delete in a row’s context menu', async () => {
    const user = open();
    fireEvent.contextMenu(within(row(N1) as HTMLElement).getByRole('link'));
    const menu = await screen.findByRole('menu');
    expect(within(menu).getByRole('menuitem', { name: /Snooze/ })).toBeTruthy();
    await user.click(within(menu).getByRole('menuitem', { name: /Delete/ }));
    expect(user.calls()).toEqual([['notification.delete', { notification_id: N1 }]]);
  });

  it('deletes all read from the header menu, up to the newest listed', async () => {
    const user = open();
    await user.click(screen.getByRole('button', { name: 'Inbox actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Delete all read' }));
    expect(user.calls()).toEqual([
      ['notification.delete_all', { read_only: true, before: '2026-12-12T09:00:00.000Z' }],
    ]);
  });

  it('asks before deleting all', async () => {
    const user = open();
    await user.click(screen.getByRole('button', { name: 'Inbox actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Delete all…' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Delete all notifications?' });
    expect(user.calls()).toEqual([]);
    await user.click(within(dialog).getByRole('button', { name: 'Delete all' }));
    expect(user.calls()).toEqual([
      ['notification.delete_all', { read_only: false, before: '2026-12-12T09:00:00.000Z' }],
    ]);
  });

  it('archives the selected notification on E, and takes an archived one back', async () => {
    const user = open();
    await user.keyboard('je');
    expect(user.calls()).toEqual([['notification.set_archived', { notification_id: N3, archived: true }]]);
    cleanup();

    const again = open(inboxStore({ notification: [notification(N1, LOGIN, { archived_at: NOW.toISOString() })] }));
    window.localStorage.setItem('thrustq:inbox-filters:acme', JSON.stringify({ showArchived: true }));
    act(() => void window.dispatchEvent(new StorageEvent('storage')));
    await again.keyboard('je');
    expect(again.calls()).toEqual([['notification.set_archived', { notification_id: N1, archived: false }]]);
    window.localStorage.clear();
  });

  it('leaves an archived notification out until the filter asks for it, and says it is archived', () => {
    open(
      inboxStore({
        notification: [notification(N1, LOGIN, { archived_at: NOW.toISOString() }), notification(N2, KEYS)],
      }),
    );
    expect(row(N1)).toBeNull();
    window.localStorage.setItem('thrustq:inbox-filters:acme', JSON.stringify({ showArchived: true }));
    act(() => void window.dispatchEvent(new StorageEvent('storage')));
    expect(row(N1)?.getAttribute('aria-label')).toContain('archived');
    expect(row(N1)?.querySelector('[data-archived]')).not.toBeNull();
    window.localStorage.clear();
  });

  it('archives all read from the header menu, up to the newest listed', async () => {
    const user = open();
    await user.click(screen.getByRole('button', { name: 'Inbox actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Archive all read' }));
    expect(user.calls()).toEqual([
      ['notification.archive_all', { read_only: true, before: '2026-12-12T09:00:00.000Z' }],
    ]);
  });

  it('marks everything as read on Shift+U', async () => {
    const user = open();
    await user.keyboard('{Shift>}U{/Shift}');
    expect(user.calls()).toEqual([['notification.mark_all_read', {}]]);
  });

  it('lists the same in the command menu', async () => {
    const user = open();
    await user.keyboard('j{Control>}k{/Control}');
    await screen.findByRole('dialog', { name: 'Command menu' });
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('combobox')));
    await user.keyboard('delete notification{Enter}');
    expect(user.calls()).toEqual([['notification.delete', { notification_id: N3 }]]);
  });

  it('does not list a snoozed notification until its time, then lists it without a reload', () => {
    vi.useFakeTimers({ now: NOW });
    open(
      inboxStore({
        notification: [
          notification(N1, LOGIN, { snoozed_until: new Date(NOW.getTime() + 60_000).toISOString() }),
          notification(N2, KEYS),
        ],
      }),
    );
    expect(row(N1)).toBeNull();
    act(() => void vi.advanceTimersByTime(61_000));
    expect(row(N1)).not.toBeNull();
  });

  it('says a reminder and a due date notice without naming a person', () => {
    open(
      inboxStore({
        notification: [
          notification(N1, LOGIN, { type: 'reminder', actor_id: BEN }),
          notification(N2, KEYS, { type: 'due_soon', actor_id: BEN, data: { due_date: '2026-12-14', overdue: true } }),
        ],
      }),
    );
    expect(row(N1)?.getAttribute('aria-label')).toMatch(/^Reminder, WEB-1/);
    expect(row(N2)?.getAttribute('aria-label')).toMatch(/^Overdue, SEC-1/);
  });
});
