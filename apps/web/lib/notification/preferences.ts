/**
 * The person's notification switches in the current workspace (P11, #442), read from the local copy: one entry per
 * type, from their row when they have set one and from the defaults of P11 when they have not (`notificationPreferenceOf`).
 * The same reading the Inbox and the server use, so the page shows what really happens.
 */
import { type NotificationType, notificationPreferenceOf } from '@thrustq/shared';
import type { Query } from '../store/query';

export type TypePreference = { type: NotificationType; in_app: boolean; email: boolean };

/** In the order of P7: assigned, mentioned, commented, status changed. Then reactions (#695), reminders and due dates (#704), initiatives (#810), pull requests. */
export const NOTIFICATION_TYPES: readonly NotificationType[] = [
  'assigned',
  'mentioned',
  'commented',
  'status_changed',
  'reacted',
  'reminder',
  'due_soon',
  'initiative_updated',
  'pull_request',
];

export function selectPreferences(query: Query, userId: string, workspaceId: string): TypePreference[] {
  const rows = new Map<NotificationType, { in_app: boolean; email: boolean }>();
  for (const row of query.rows('notification_preference')) {
    if (row.user_id === userId && row.workspace_id === workspaceId) rows.set(row.type, row);
  }
  return NOTIFICATION_TYPES.map((type) => ({ type, ...notificationPreferenceOf(type, rows.get(type)) }));
}
