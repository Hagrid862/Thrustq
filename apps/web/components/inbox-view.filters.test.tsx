// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BEN, inboxStore, KEYS, LOGIN, N1, N2, N3, notification } from '../lib/inbox/inbox-fixture';
import { setViewportWidth } from '../lib/testing/viewport';
import { clearSelectionMemory } from '../lib/use-selection';
import { CommandMenuProvider } from './command-menu-provider';
import { InboxView } from './inbox-view';
import { fakeEngine, ListProviders, pulled } from './list-view-testing';

vi.mock('next/navigation', async () => (await import('../lib/testing/search-params')).navigationMock());

// #704: the Inbox filters.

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
  return Object.assign(userEvent.setup(), { calls });
}

const rowIds = () =>
  [...document.querySelectorAll('[data-notification-id]')].map((row) => row.getAttribute('data-notification-id'));

async function pick(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(screen.getByRole('button', { name: 'Filter notifications' }));
  await user.click(await screen.findByRole('menuitemcheckbox', { name }));
}

beforeEach(() => {
  window.localStorage.clear();
  window.history.replaceState(null, '', '/acme/inbox');
  setViewportWidth(1440);
  clearSelectionMemory();
});
afterEach(cleanup);

describe('the filters of the Inbox (#704)', () => {
  it('keeps the unread ones, shows a chip for it, and remembers it', async () => {
    const user = open();
    await pick(user, 'Unread only');
    expect(rowIds()).toEqual([N2, N1]);
    cleanup();
    open();
    expect(rowIds()).toEqual([N2, N1]);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(rowIds()).toEqual([N3, N2, N1]);
  });

  it('filters by type from the submenu and takes the chip off again', async () => {
    const user = open();
    await user.click(screen.getByRole('button', { name: 'Filter notifications' }));
    const type = await screen.findByRole('menuitem', { name: 'Type' });
    await user.keyboard('{ArrowDown}');
    await waitFor(() => expect(document.activeElement).toBe(type));
    await user.keyboard('{ArrowRight}');
    const assigned = await screen.findByRole('menuitemcheckbox', { name: 'Assigned to you' });
    await waitFor(() => expect(document.activeElement).toBe(assigned));
    await user.keyboard('{Enter}');
    expect(rowIds()).toEqual([N2]);
    await user.click(screen.getByRole('button', { name: /Remove.*Type/ }));
    expect(rowIds()).toEqual([N3, N2, N1]);
  });

  it('says when nothing matches, and clears from there', async () => {
    const user = open(inboxStore({ notification: [notification(N1, LOGIN, { read_at: '2026-12-13T09:00:00.000Z' })] }));
    await pick(user, 'Unread only');
    const main = within(screen.getByRole('main'));
    expect(main.getByText('No notifications match these filters.')).toBeTruthy();
    // The chip row's "Clear filters" and the empty state's, as on the issue lists.
    await user.click(main.getAllByRole('button', { name: 'Clear filters' })[0] as HTMLElement);
    expect(rowIds()).toEqual([N1]);
  });

  it('shows a snoozed one when asked, and unsnoozes it', async () => {
    const user = open(
      inboxStore({ notification: [notification(N2, KEYS, { snoozed_until: '2099-01-01T09:00:00.000Z' })] }),
    );
    expect(rowIds()).toEqual([]);
    await pick(user, 'Show snoozed');
    expect(rowIds()).toEqual([N2]);
    expect(document.querySelector('[data-snoozed]')).not.toBeNull();
    await user.keyboard('jh');
    const dialog = await screen.findByRole('dialog', { name: 'Snooze until' });
    await user.click(within(dialog).getByRole('button', { name: 'Unsnooze' }));
    expect(user.calls()).toEqual([['notification.snooze', { notification_id: N2, until: null }]]);
  });

  it('deletes all of the Inbox, not only what the filters leave', async () => {
    const user = open();
    await pick(user, 'Unread only');
    await user.click(screen.getByRole('button', { name: 'Inbox actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Delete all read' }));
    expect(user.calls()).toEqual([
      ['notification.delete_all', { read_only: true, before: '2026-12-12T09:00:00.000Z' }],
    ]);
  });

  it('marks all read from the actions menu too, for phones with no room for the button', async () => {
    const user = open();
    await user.click(screen.getByRole('button', { name: 'Inbox actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Mark all as read' }));
    expect(user.calls()).toEqual([['notification.mark_all_read', {}]]);
  });

  it('moves focus to the next chip when one is removed, then to the page', async () => {
    const user = open();
    await pick(user, 'Unread only');
    await pick(user, 'Show snoozed');
    const chips = () => screen.queryAllByRole('button', { name: /^Remove/ });
    await user.click(chips()[0] as HTMLElement);
    await waitFor(() => expect(document.activeElement).toBe(chips()[0]));
    await user.click(chips()[0] as HTMLElement);
    await waitFor(() => expect(document.activeElement).toBe(document.getElementById('content')));
  });

  it('offers no "Delete all" while every listed one is snoozed', async () => {
    const user = open(
      inboxStore({ notification: [notification(N2, KEYS, { snoozed_until: '2099-01-01T09:00:00.000Z' })] }),
    );
    await pick(user, 'Show snoozed');
    await user.click(screen.getByRole('button', { name: 'Inbox actions' }));
    const item = await screen.findByRole('menuitem', { name: 'Delete all…' });
    expect(item.getAttribute('aria-disabled')).toBe('true');
  });
});
