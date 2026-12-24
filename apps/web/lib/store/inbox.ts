/**
 * What the Inbox shows (P7 to P11, #436), read from the local copy. A notification row exists when the type's in-app
 * OR email switch was on when it was made (#434), so the Inbox filters again, at read time:
 *
 * - the person's **current** in-app switch for its type must be on (a row made only for the email digest stays out),
 *   with the defaults of P11 when they never set it (`notificationPreferenceOf`);
 * - the person must still see the issue (P8): it is in the copy, in a project they can see. The server sends only such
 *   rows, but the copy can hold one until the next pull purges it;
 * - it must not be snoozed at `now` (#704). One whose snooze has passed is ordered by the moment it came back.
 */
import { type NotificationType, notificationPreferenceOf } from '@thrustq/shared';
import { canSeeProject, type Query, selectWorkspaceRole } from './query';

/** The in-app switches the person has set, by `workspace_id:type`. A type with no row has its default. */
function inAppSwitches(query: Query, userId: string): Map<string, boolean> {
  const switches = new Map<string, boolean>();
  for (const row of query.rows('notification_preference')) {
    if (row.user_id === userId) switches.set(`${row.workspace_id}:${row.type}`, row.in_app);
  }
  return switches;
}

/** Whether the in-app switch of `type` is on for the person in `workspaceId`. */
function inAppOn(switches: ReadonlyMap<string, boolean>, workspaceId: string, type: NotificationType): boolean {
  const set = switches.get(`${workspaceId}:${type}`);
  return notificationPreferenceOf(type, set === undefined ? undefined : { in_app: set }).in_app;
}

/**
 * The IDs among `ids` (rows of `userId`) that the Inbox shows, in the order given. The rows are read with `peek`: the
 * fields used here (`issue_id`, `type`, `workspace_id`) never change, and `ids` comes from an index, which already
 * changes when a row comes or goes. A read or unread change therefore doesn't recompute the list.
 */
function shownIds(query: Query, userId: string, ids: readonly string[]): string[] {
  if (ids.length === 0) return [];
  const role = selectWorkspaceRole(query, userId);
  if (role === null) return [];
  const switches = inAppSwitches(query, userId);
  const seen = new Map<string, boolean>();
  const shown: string[] = [];
  for (const id of ids) {
    const notification = query.peek('notification', id);
    if (!notification || !inAppOn(switches, notification.workspace_id, notification.type)) continue;
    const issue = query.row('issue', notification.issue_id);
    if (!issue) continue;
    let visible = seen.get(issue.project_id);
    if (visible === undefined) {
      const project = query.row('project', issue.project_id);
      visible = project !== undefined && canSeeProject(query, project, userId, role);
      seen.set(issue.project_id, visible);
    }
    if (visible) shown.push(id);
  }
  return shown;
}

/** The person's snoozed notifications at `now`, and the ones that came back, each with the time of its snooze. */
function snoozes(query: Query, userId: string, now: string) {
  const running = new Map<string, string>();
  const woken = new Map<string, string>();
  for (const id of query.ids('snoozedNotificationsByUser', userId)) {
    // `row`, not `peek`: the time of a snooze changes in place.
    const until = query.row('notification', id)?.snoozed_until;
    if (until) (until > now ? running : woken).set(id, until);
  }
  return { running, woken };
}

/** The notifications of the Inbox, newest first, read and unread. */
export function selectInboxIds(query: Query, userId: string, now: string): string[] {
  const { running, woken } = snoozes(query, userId, now);
  const all = shownIds(query, userId, query.ids('notificationsByUser', userId));
  if (running.size === 0 && woken.size === 0) return all;
  const ids = running.size === 0 ? all : all.filter((id) => !running.has(id));
  if (woken.size === 0) return ids;
  const at = (id: string) => woken.get(id) ?? query.peek('notification', id)?.created_at ?? '';
  return [...ids].sort((a, b) => (at(a) === at(b) ? 0 : at(a) < at(b) ? 1 : -1));
}

/** How many of them are unread: the count next to Inbox in the sidebar. */
export function selectUnreadInboxCount(query: Query, userId: string, now: string): number {
  const { running } = snoozes(query, userId, now);
  const unread = query.ids('unreadNotificationsByUser', userId);
  return shownIds(query, userId, running.size === 0 ? unread : unread.filter((id) => !running.has(id))).length;
}

/** When the next snoozed notification comes back after `now`, or `null`. */
export function selectNextWake(query: Query, userId: string, now: string): string | null {
  let next: string | null = null;
  for (const until of snoozes(query, userId, now).running.values()) {
    if (next === null || until < next) next = until;
  }
  return next;
}
