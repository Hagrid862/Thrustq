import { describe, expect, it } from 'vitest';
import {
  ANA,
  BEN,
  inboxStore,
  KEYS,
  LOGIN,
  N1,
  N2,
  N3,
  N4,
  notification,
  OPS_TASK,
  preference,
} from '../inbox/inbox-fixture';
import { id } from '../local-db/testing';
import { selectInboxIds, selectUnreadInboxCount } from './inbox';
import { Query } from './query';
import type { Store } from './store';
import type { TableRows } from './tables';

const ids = (store: Store, userId = BEN) => selectInboxIds(new Query(store), userId);
const unread = (store: Store, userId = BEN) => selectUnreadInboxCount(new Query(store), userId);

describe('the Inbox selectors', () => {
  it('lists the person’s notifications newest first, read and unread, and counts the unread ones', () => {
    const store = inboxStore();
    expect(ids(store)).toEqual([N3, N2, N1]);
    expect(unread(store)).toBe(2);
  });

  it('breaks a tie of the time by the ID, so the order is stable', () => {
    const at = '2026-12-12T09:00:00.000Z';
    const store = inboxStore({
      notification: [notification(N1, LOGIN, { created_at: at }), notification(N2, KEYS, { created_at: at })],
    });
    expect(ids(store)).toEqual([N2, N1]);
  });

  it('leaves out the notifications of other people', () => {
    const store = inboxStore({
      notification: [notification(N1, LOGIN), notification(N2, LOGIN, { user_id: ANA })],
    });
    expect(ids(store)).toEqual([N1]);
    expect(ids(store, ANA)).toEqual([N2]);
    expect(unread(store)).toBe(1);
  });

  it('shows every type by default: the in-app switch is on until the person turns it off (#431)', () => {
    const store = inboxStore({
      notification: (['assigned', 'mentioned', 'commented', 'status_changed'] as const).map((type, index) =>
        notification(id(`e${index}`), LOGIN, { type }),
      ),
    });
    expect(ids(store)).toHaveLength(4);
  });

  it('leaves out a type whose in-app switch is off now, even when its email switch is on (a row made for the digest)', () => {
    const store = inboxStore({
      notification: [notification(N1, LOGIN, { type: 'commented' }), notification(N2, KEYS, { type: 'assigned' })],
      notification_preference: [preference(id('p1'), 'assigned', { in_app: false, email: true })],
    });
    expect(ids(store)).toEqual([N1]);
    expect(unread(store)).toBe(1);
  });

  it('follows the switch as it is now: turning it off hides rows made earlier, turning it on brings them back', () => {
    const store = inboxStore();
    expect(ids(store)).toContain(N2);
    store.batch((tx) =>
      tx.putConfirmed('notification_preference', preference(id('p1'), 'assigned', { in_app: false, email: false })),
    );
    expect(ids(store)).not.toContain(N2);
    store.batch((tx) =>
      tx.putConfirmed('notification_preference', preference(id('p1'), 'assigned', { in_app: true, email: false })),
    );
    expect(ids(store)).toContain(N2);
  });

  it('reads the switches of the person, not of anyone else', () => {
    const store = inboxStore({
      notification_preference: [{ ...preference(id('p1'), 'assigned', { in_app: false, email: false }), user_id: ANA }],
    });
    expect(ids(store)).toContain(N2);
  });

  it('leaves out a notification about an issue in a project the person can’t see (P8)', () => {
    const store = inboxStore({
      notification: [notification(N1, LOGIN), notification(N2, OPS_TASK)],
    });
    expect(ids(store)).toEqual([N1]);
    expect(unread(store)).toBe(1);
  });

  it('leaves out a notification about an issue that is not in the copy', () => {
    const store = inboxStore({ notification: [notification(N1, LOGIN), notification(N4, id('d99'))] });
    expect(ids(store)).toEqual([N1]);
  });

  it('is empty until the person’s membership is in the copy', () => {
    const store = inboxStore({ workspace_member: [] as TableRows['workspace_member'] });
    expect(ids(store)).toEqual([]);
    expect(unread(store)).toBe(0);
  });

  it('changes the count when one is read, and not the list', () => {
    const store = inboxStore();
    const before = ids(store);
    store.batch((tx) =>
      tx.putConfirmed('notification', {
        ...(store.row('notification', N1) as never),
        read_at: '2026-12-13T09:00:00.000Z',
      }),
    );
    expect(ids(store)).toEqual(before);
    expect(unread(store)).toBe(1);
  });
});
