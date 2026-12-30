// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BEN, preference } from '../lib/inbox/inbox-fixture';
import { id } from '../lib/local-db/testing';
import { listRows } from '../lib/store/list-fixture';
import { Store } from '../lib/store/store';
import type { TableRows } from '../lib/store/tables';
import type { SyncStatus } from '../lib/sync/status';
import { isChecked } from '../lib/testing/checked';
import { setViewportWidth } from '../lib/testing/viewport';
import { fakeEngine, ListProviders, pulled } from './list-view-testing';
import { NotificationPreferencesPage } from './notification-preferences-page';

// #442: the person's own switches for the workspace, from the local copy, written with notification_preference.set.

vi.mock('next/navigation', async () => (await import('../lib/testing/search-params')).navigationMock());

function open({
  userId = BEN,
  status = pulled,
  extra = {},
  ready = true,
}: {
  userId?: string;
  status?: SyncStatus;
  extra?: TableRows;
  ready?: boolean;
} = {}) {
  const store = new Store();
  store.batch((tx) => {
    tx.replaceConfirmed({ ...listRows, ...extra });
    if (ready) tx.setStatus('ready');
  });
  const engine = fakeEngine(status);
  render(
    <ListProviders store={store} userId={userId} engine={engine}>
      <NotificationPreferencesPage />
    </ListProviders>,
  );
  return Object.assign(userEvent.setup(), { engine, store });
}

const toggle = (group: string, label: 'In-app' | 'Email') =>
  within(screen.getByRole('group', { name: group })).getByRole('switch', { name: label }) as HTMLInputElement;

describe('the Notifications page (#442)', () => {
  beforeEach(() => setViewportWidth(1440));
  afterEach(cleanup);

  it('lists the types of P7 and reactions in order, each a group with an In-app and an Email switch', () => {
    open();
    expect(screen.getByRole('heading', { level: 1, name: 'Notifications' })).toBeTruthy();
    expect(screen.getAllByRole('group')).toHaveLength(9);
    expect(screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent)).toEqual([
      'Assigned to you',
      'Mentions',
      'New comments',
      'Status changes',
      'Reactions',
      'Reminders',
      'Due dates',
      'Initiative updates',
      'Pull requests',
    ]);
    expect(screen.getAllByRole('switch')).toHaveLength(18);
  });

  it('shows the defaults of P11 before anything is set: in-app on, email on for assigned and mentioned only', () => {
    open();
    expect(isChecked(toggle('Assigned to you', 'In-app'))).toBe(true);
    expect(isChecked(toggle('Assigned to you', 'Email'))).toBe(true);
    expect(isChecked(toggle('Mentions', 'In-app'))).toBe(true);
    expect(isChecked(toggle('Mentions', 'Email'))).toBe(true);
    expect(isChecked(toggle('New comments', 'In-app'))).toBe(true);
    expect(isChecked(toggle('New comments', 'Email'))).toBe(false);
    expect(isChecked(toggle('Status changes', 'In-app'))).toBe(true);
    expect(isChecked(toggle('Status changes', 'Email'))).toBe(false);
  });

  it('shows the person’s own row, not another person’s', () => {
    open({
      extra: {
        notification_preference: [
          preference(id('b1'), 'commented', { in_app: false, email: true }),
          { ...preference(id('b2'), 'assigned', { in_app: false, email: false }), user_id: id('a1') },
        ],
      },
    });
    expect(isChecked(toggle('New comments', 'In-app'))).toBe(false);
    expect(isChecked(toggle('New comments', 'Email'))).toBe(true);
    expect(isChecked(toggle('Assigned to you', 'In-app'))).toBe(true);
  });

  it('sends only the switch that was turned, with Space and no mouse', async () => {
    const user = open();
    toggle('New comments', 'In-app').focus();
    await user.keyboard(' ');
    expect(user.engine.mutate).toHaveBeenCalledTimes(1);
    expect(user.engine.mutate).toHaveBeenCalledWith('notification_preference.set', {
      type: 'commented',
      in_app: false,
    });
    toggle('Assigned to you', 'Email').focus();
    await user.keyboard(' ');
    expect(user.engine.mutate).toHaveBeenLastCalledWith('notification_preference.set', {
      type: 'assigned',
      email: false,
    });
  });

  it('is reached with Tab through all eight switches, type by type', async () => {
    const user = open();
    const seen: string[] = [];
    // The header's buttons come first; the switches are the next ten stops, in reading order.
    toggle('Assigned to you', 'In-app').focus();
    for (let step = 0; step < 10; step += 1) {
      if (step > 0) await user.tab();
      const control = document.activeElement as HTMLElement;
      seen.push(
        `${control.closest('fieldset')?.getAttribute('data-notification-type')}:${control.closest('label')?.textContent}`,
      );
    }
    expect(seen).toEqual([
      'assigned:In-app',
      'assigned:Email',
      'mentioned:In-app',
      'mentioned:Email',
      'commented:In-app',
      'commented:Email',
      'status_changed:In-app',
      'status_changed:Email',
      'reacted:In-app',
      'reacted:Email',
    ]);
  });

  it('works offline: the change queues like any other', async () => {
    const user = open({ status: { ...pulled, state: 'offline' } });
    toggle('Status changes', 'Email').focus();
    await user.keyboard(' ');
    expect(user.engine.mutate).toHaveBeenCalledWith('notification_preference.set', {
      type: 'status_changed',
      email: true,
    });
  });

  it('keeps the switches focusable but changes nothing while sync is stopped, and says why', async () => {
    const user = open({ status: { ...pulled, stopped: { reason: 'stopped' } as never } });
    const input = toggle('New comments', 'In-app');
    expect(input.getAttribute('aria-disabled')).toBe('true');
    input.focus();
    await user.keyboard(' ');
    expect(user.engine.mutate).not.toHaveBeenCalled();
    expect(screen.getByText(/Sync stopped/)).toBeTruthy();
  });

  it('says the choices are the person’s own and per workspace', () => {
    open();
    expect(screen.getByText(/Choose what reaches you in /)).toBeTruthy();
    expect(screen.getByText(/Another workspace has its own/)).toBeTruthy();
  });

  it('shows the skeleton, not the switches, until the local copy is ready', () => {
    open({ ready: false });
    expect(screen.queryAllByRole('switch')).toHaveLength(0);
    expect(screen.getByRole('heading', { level: 1, name: 'Notifications' })).toBeTruthy();
  });

  it('is Not found for someone who is not a member of the workspace, once the copy has had its first pull', () => {
    open({ userId: id('77') });
    expect(screen.queryAllByRole('switch')).toHaveLength(0);
    expect(screen.queryByRole('heading', { level: 1, name: 'Notifications' })).toBeNull();
  });
});
