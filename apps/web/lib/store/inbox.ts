/**
 * What the Inbox shows (P7 to P11, #436), read from the local copy. A notification row exists when the type's in-app
 * OR email switch was on when it was made (#434), so the Inbox filters again, at read time:
 *
 * - the person's **current** in-app switch for its type must be on (a row made only for the email digest stays out),
 *   with the defaults of P11 when they never set it (`notificationPreferenceOf`);
 * - the person must still see the issue (P8): it is in the copy, in a project they can see. The server sends only such
 *   rows, but the copy can hold one until the next pull purges it;
 * - it must not be snoozed at `now` (#704), unless the filters ask for snoozed ones. One whose snooze has passed is
 *   ordered by the moment it came back;
 * - it must not be archived, unless the filters ask for archived ones.
 */
import { type NotificationType, notificationPreferenceOf, type SyncRow } from '@thrustq/shared';
import { type InboxFilters, isSystemNotification } from '../inbox/filters';
import { canSeeProject, personLabel, type Query, selectWorkspaceRole } from './query';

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
 * Where a notification points, for the filters: the project and the team of its issue, or of its document. An
 * initiative's has neither. `null` when what it is about is not in the copy, or is in a project the person can't see.
 */
function placeOf(
  query: Query,
  row: SyncRow<'notification'>,
  canSee: (projectId: string) => boolean,
): { projectId: string; teamId: string } | null {
  if (row.issue_id !== null) {
    const issue = query.row('issue', row.issue_id);
    if (!issue || !canSee(issue.project_id)) return null;
    return { projectId: issue.project_id, teamId: query.row('project', issue.project_id)?.team_id ?? '' };
  }
  // An initiative or a document (#810). The server sends only the ones the person may see.
  if (row.initiative_id) return query.row('initiative', row.initiative_id) ? { projectId: '', teamId: '' } : null;
  const document = row.document_id ? query.row('document', row.document_id) : undefined;
  if (!document) return null;
  const { project_id: projectId, team_id: teamId } = document;
  if (projectId === null) return { projectId: '', teamId: teamId ?? '' };
  return canSee(projectId) ? { projectId, teamId: query.row('project', projectId)?.team_id ?? '' } : null;
}

/**
 * The IDs among `ids` (rows of `userId`) that the Inbox shows, in the order given. The rows are read with `peek`: the
 * fields used here (what it is about, `type`, `workspace_id`) never change, and `ids` comes from an index, which already
 * changes when a row comes or goes. A read or unread change therefore doesn't recompute the list.
 */
function shownIds(query: Query, userId: string, ids: readonly string[]): string[] {
  if (ids.length === 0) return [];
  const role = selectWorkspaceRole(query, userId);
  if (role === null) return [];
  const switches = inAppSwitches(query, userId);
  const seen = new Map<string, boolean>();
  const canSee = (projectId: string) => {
    let visible = seen.get(projectId);
    if (visible === undefined) {
      const project = query.row('project', projectId);
      visible = project !== undefined && canSeeProject(query, project, userId, role);
      seen.set(projectId, visible);
    }
    return visible;
  };
  const shown: string[] = [];
  for (const id of ids) {
    const notification = query.peek('notification', id);
    if (!notification || !inAppOn(switches, notification.workspace_id, notification.type)) continue;
    if (placeOf(query, notification, canSee)) shown.push(id);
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

/** The ones among `ids` (rows the Inbox shows) that pass the filters, in the order given. */
function filtered(query: Query, ids: string[], filters: InboxFilters): string[] {
  const { type, from, team, project, unreadOnly } = filters;
  if (!unreadOnly && type.length + from.length + team.length + project.length === 0) return ids;
  return ids.filter((id) => {
    // `row` for what can be read or changed later: the read state.
    const row = unreadOnly ? query.row('notification', id) : query.peek('notification', id);
    if (!row || (unreadOnly && row.read_at !== null)) return false;
    if (type.length > 0 && !type.includes(row.type)) return false;
    // A reminder and a due date are from no one.
    if (from.length > 0 && (isSystemNotification(row.type) || !from.includes(row.actor_id))) return false;
    if (team.length + project.length === 0) return true;
    // `ids` are rows the Inbox shows, so the person sees the project.
    const place = placeOf(query, row, () => true);
    if (project.length > 0 && !project.includes(place?.projectId ?? '')) return false;
    return team.length === 0 || team.includes(place?.teamId ?? '');
  });
}

/** The notifications of the Inbox, newest first, read and unread, narrowed by `filters` when given. */
export function selectInboxIds(query: Query, userId: string, now: string, filters?: InboxFilters): string[] {
  const { running, woken } = snoozes(query, userId, now);
  const shown = shownIds(query, userId, query.ids('notificationsByUser', userId));
  const awakeOnes = running.size === 0 || filters?.showSnoozed ? shown : shown.filter((id) => !running.has(id));
  const archived = new Set(query.ids('archivedNotificationsByUser', userId));
  const awake = archived.size === 0 || filters?.showArchived ? awakeOnes : awakeOnes.filter((id) => !archived.has(id));
  const ids = filters ? filtered(query, awake, filters) : awake;
  if (woken.size === 0) return ids;
  const at = (id: string) => woken.get(id) ?? query.peek('notification', id)?.created_at ?? '';
  return [...ids].sort((a, b) => (at(a) === at(b) ? 0 : at(a) < at(b) ? 1 : -1));
}

/** When each of `ids` is shown at: when its snooze ended, if it had one, or when it was made. */
export function selectInboxTimes(query: Query, userId: string, ids: readonly string[], now: string): string[] {
  const { woken } = snoozes(query, userId, now);
  return ids.map((id) => woken.get(id) ?? query.peek('notification', id)?.created_at ?? '');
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

/** What the Inbox's filter menu offers beyond the types: who and what its notifications are about, by name. */
export type InboxFilterOptions = Readonly<Record<'from' | 'team' | 'project', readonly { id: string; name: string }[]>>;

export function selectInboxFilterOptions(query: Query, userId: string): InboxFilterOptions {
  const from = new Map<string, string>();
  const team = new Map<string, string>();
  const project = new Map<string, string>();
  for (const id of shownIds(query, userId, query.ids('notificationsByUser', userId))) {
    const row = query.peek('notification', id);
    if (!row) continue;
    if (!isSystemNotification(row.type) && !from.has(row.actor_id)) {
      const user = query.row('user', row.actor_id);
      if (user) from.set(user.id, personLabel(user));
    }
    const place = placeOf(query, row, () => true);
    const found = place?.projectId ? query.row('project', place.projectId) : undefined;
    if (found) project.set(found.id, found.name);
    const owner = place?.teamId ? query.row('team', place.teamId) : undefined;
    if (owner) team.set(owner.id, owner.name);
  }
  const listed = (names: Map<string, string>) =>
    [...names].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  return { from: listed(from), team: listed(team), project: listed(project) };
}
