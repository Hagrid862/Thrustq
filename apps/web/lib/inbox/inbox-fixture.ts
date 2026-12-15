/**
 * Notifications for the tests of the Inbox (#436), on top of the list fixture: Ben (a member of team Web and of the
 * private project Security) has notifications from Ana. Imported only by tests.
 */
import type { SyncRow } from '@thrustq/shared';
import { ANA, BEN, id, rows, WORKSPACE } from '../local-db/testing';
import { APP_TASK, KEYS, LOGIN, LOOSE, listStore, OPS_TASK } from '../store/list-fixture';
import type { Store } from '../store/store';
import type { TableRows } from '../store/tables';

export { ANA, APP_TASK, BEN, KEYS, LOGIN, LOOSE, OPS_TASK };

export const N1 = id('f1');
export const N2 = id('f2');
export const N3 = id('f3');
export const N4 = id('f4');

/** One of Ben's notifications from Ana, unread, made at `created_at`. */
export function notification(
  notificationId: string,
  issueId: string,
  extra: Partial<SyncRow<'notification'>> = {},
): SyncRow<'notification'> {
  return {
    ...rows.notification(notificationId, issueId),
    user_id: BEN,
    actor_id: ANA,
    ...extra,
  };
}

/** Ben's switches for `type`, in the workspace. */
export function preference(
  prefId: string,
  type: SyncRow<'notification_preference'>['type'],
  values: { in_app: boolean; email: boolean },
): SyncRow<'notification_preference'> {
  return { ...rows.preference(prefId), user_id: BEN, workspace_id: WORKSPACE, type, ...values };
}

/**
 * Ben's Inbox: a comment on Fix the login (oldest), an assignment on Rotate keys and a status change of Fix the login to In
 * Review (newest, already read).
 */
export const inboxRows = {
  notification: [
    notification(N1, LOGIN, { type: 'commented', created_at: '2026-12-10T09:00:00.000Z' }),
    notification(N2, KEYS, { type: 'assigned', created_at: '2026-12-11T09:00:00.000Z' }),
    notification(N3, LOGIN, {
      type: 'status_changed',
      data: { from: 'todo', to: 'in_review' },
      created_at: '2026-12-12T09:00:00.000Z',
      read_at: '2026-12-12T10:00:00.000Z',
    }),
  ],
} satisfies TableRows;

export function inboxStore(overrides: TableRows = {}): Store {
  return listStore({ ...inboxRows, ...overrides });
}
