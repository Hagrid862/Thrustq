// The optimistic mutators (sync-protocol.md, Optimistic changes): what a client shows for a queued mutation before
// the server confirms it. One per offline mutation, replayed on top of the confirmed copy after every pull (rebase).
// The server doesn't run them: its handlers are the truth, and the pull that follows replaces every optimistic row.

import { CYCLE_ACTIVE_STATUSES, utcDate } from '../cycle.js';
import { DASHBOARD_MAX_CHARTS } from '../dashboard.js';
import { DOCUMENT_MAX_DEPTH, documentDepth, documentDescendants, withReaction } from '../document.js';
import { isEstimateOnScale } from '../estimate.js';
import { FAVORITE_LIMIT, reorderFavorites } from '../favorite.js';
import { canonicalIssueRelation, type IssueRelationKey } from '../issue-relation.js';
import { type IssueStatus, isClosedStatus } from '../issue-status.js';
import { notificationPreferenceOf, typesWithInAppOff } from '../notification.js';
import { slaAfter, slaHoursOf } from '../sla.js';
import { statusOfIssue } from '../team-status.js';
import type { MutationResult, OfflineMutationName, ParsedMutationArgs } from './mutations.js';
import type { SyncEntity, SyncRow } from './rows.js';

/**
 * What an optimistic mutator reads and writes: the confirmed copy with the writes of the queue entries before it.
 * The web store implements it over an overlay (`apps/web/lib/store/view.ts`); tests use a plain map.
 */
export interface SyncView {
  get<E extends SyncEntity>(entity: E, id: string): SyncRow<E> | undefined;
  /** Every row of an entity, e.g. the labels of an issue or the person's markers. */
  rows<E extends SyncEntity>(entity: E): Iterable<SyncRow<E>>;
  /**
   * The `issue_label` rows of one issue, in no particular order. Its own method and not a filter over `rows`, which
   * would read every label of the workspace once per mutation: a bulk change replays one mutation per issue (#606).
   */
  issueLabels(issueId: string): Iterable<SyncRow<'issue_label'>>;
  /** Writes a whole new row object. A mutator never changes a row it read. */
  put<E extends SyncEntity>(entity: E, row: SyncRow<E>): void;
  /** Removes one row. Unlike a pull's delete of an issue, it takes nothing else along. */
  delete(entity: SyncEntity, id: string): void;
}

/**
 * Everything a mutator may read besides the view and the arguments, all taken from the queue entry, so replaying an
 * entry gives the same rows every time (spec, The queue): no clock, no randomness.
 */
export type MutatorContext<N extends OfflineMutationName = OfflineMutationName> = {
  /** The person who made the mutation: `creator_id`, `author_id`, `user_id` of rows it creates. */
  userId: string;
  /** The workspace of the local copy. */
  workspaceId: string;
  /** The entry's `mutation_id`. Local IDs of rows the server will create with its own IDs derive from it. */
  mutationId: string;
  /** When the person acted: the time in the `mutation_id` (a `uuid7`). `created_at` and `updated_at` of new values. */
  at: string;
  /** The `applied` result once the server answered (the issue `number`), else `null`. */
  result: MutationResult<N> | null;
};

/**
 * The client's optimistic mutators: one per offline name, so a missing one is a type error. Online mutations are not
 * applied optimistically. A mutator reads the view, writes through it, and returns nothing. A target that isn't in
 * the view (deleted meanwhile, or its create was dropped) is skipped: the dangling rule removes the entry.
 */
export type OptimisticMutators<View extends SyncView = SyncView> = {
  [N in OfflineMutationName]: (view: View, args: ParsedMutationArgs<N>, context: MutatorContext<N>) => void;
};

/**
 * The `number` of an optimistic issue the server hasn't numbered yet. No server row has it: numbers start at 1. The
 * UI shows `WEB-?` for it, and indexes by key leave it out. It stays local; it's never sent.
 */
export const UNASSIGNED_ISSUE_NUMBER = 0;

/** Whether an issue has its server number, i.e. its key (`WEB-7`) can be shown and resolved. */
export function hasIssueNumber(issue: Pick<SyncRow<'issue'>, 'number'>): boolean {
  return Number.isInteger(issue.number) && issue.number > UNASSIGNED_ISSUE_NUMBER;
}

/** The Unix milliseconds of a `uuid7` (its first 48 bits) as a protocol `timestamp`. */
export function uuid7Timestamp(id: string): string {
  const hex = id.replaceAll('-', '').slice(0, 12);
  const ms = Number.parseInt(hex, 16);
  if (hex.length !== 12 || !Number.isFinite(ms)) throw new Error(`Not a uuid7: ${id}`);
  return new Date(ms).toISOString();
}

/**
 * The team a saved view can be shared with: its own team, or the team of its project (P5). `null` for My issues, and
 * for a project view whose project is not in the view, where the server decides.
 */
export function savedViewTeamId(view: SyncView, saved: SyncRow<'saved_view'>): string | null {
  if (saved.scope === 'team') return saved.team_id;
  if (saved.scope === 'project' && saved.project_id) return view.get('project', saved.project_id)?.team_id ?? null;
  return null;
}

/** The person's own dashboard, or nothing. */
function ownDashboard(view: SyncView, dashboardId: string, userId: string): SyncRow<'dashboard'> | null {
  const row = view.get('dashboard', dashboardId);
  return row && row.user_id === userId ? row : null;
}

/** The local ID of an `issue_label` row a mutation adds. The pull brings the server's row, which replaces it. */
export function optimisticIssueLabelId(mutationId: string, labelId: string): string {
  return `${mutationId}:${labelId}`;
}

/**
 * The local ID of an `issue_relation` row a mutation adds: the mutation's own id, which is a `uuid7` and so a valid row
 * id, and one row per mutation. The pull brings the server's row (or none, when the relation was there already),
 * which replaces it.
 */
export function optimisticIssueRelationId(mutationId: string): string {
  return mutationId;
}

/**
 * The local ID of an `issue_subscription` or a `notification_preference` row a mutation creates: the mutation's own id,
 * which is a `uuid7` and so a valid row id. The pull brings the server's row, which replaces it.
 */
export function optimisticNotificationSettingId(mutationId: string): string {
  return mutationId;
}

/** The local ID of a `group_collapse` row a mutation creates: the mutation's own id (a `uuid7`). The pull brings the server's row. */
export function optimisticGroupCollapseId(mutationId: string): string {
  return mutationId;
}

/** The local ID of a `favorite` row a mutation creates: the mutation's own id. The pull brings the server's row. */
export function optimisticFavoriteId(mutationId: string): string {
  return mutationId;
}

/** The person's favorites in this workspace. */
function favoritesOf(view: SyncView, userId: string, workspaceId: string): SyncRow<'favorite'>[] {
  return [...view.rows('favorite')].filter((row) => row.user_id === userId && row.workspace_id === workspaceId);
}

type IssueRow = SyncRow<'issue'>;
type IssueField =
  | 'title'
  | 'status'
  | 'status_id'
  | 'completed_at'
  | 'priority'
  | 'assignee_id'
  | 'due_date'
  | 'parent_id'
  | 'cycle_id'
  | 'milestone_id'
  | 'estimate'
  | 'archived_at';

/** Sets one field of an issue. Setting the value it has is a no-op, as on the server (spec, No-ops). */
function setIssueField<F extends IssueField>(
  view: SyncView,
  issueId: string,
  field: F,
  value: IssueRow[F],
  at: string,
): void {
  const issue = view.get('issue', issueId);
  if (!issue || issue[field] === value) return;
  view.put('issue', { ...issue, [field]: value, updated_at: at });
}

/**
 * Whether the server would accept `parentId` as the parent of `issueId` (`invalid_parent`, spec "Rejection codes"):
 * the parent is another issue of the same project with no parent of its own, and the issue has no sub-issues. A parent
 * the view doesn't have is skipped too: the server answers `not_found`, and the dangling rule drops the entry. The view
 * then never shows a sub-issue across projects or on a second level, which the screens that group by parent rely on.
 */
function canBeParent(view: SyncView, issueId: string, parentId: string): boolean {
  const issue = view.get('issue', issueId);
  const parent = view.get('issue', parentId);
  if (!issue || !parent || parent.id === issue.id) return false;
  if (parent.project_id !== issue.project_id || parent.parent_id !== null) return false;
  for (const row of view.rows('issue')) if (row.parent_id === issueId) return false;
  return true;
}

/**
 * Whether the server would accept `cycleId` for `issueId` (`invalid_cycle`, P2): the cycle belongs to the team that
 * owns the issue's project. A cycle or project the view doesn't have is skipped too: the server answers `not_found`
 * for a cycle the person can't see, and the dangling rule drops the entry. The view then never shows an issue in a
 * cycle of another team, which the cycle screens rely on.
 */
function canBeInCycle(view: SyncView, projectId: string, cycleId: string): boolean {
  const project = view.get('project', projectId);
  const cycle = view.get('cycle', cycleId);
  return project !== undefined && cycle !== undefined && cycle.team_id === project.team_id;
}

/**
 * Whether the server would accept `estimate` for an issue of `projectId`: the value is on the scale of the team that
 * owns the project (`validation_failed`). A project or team the view doesn't have is skipped too.
 */
function canEstimate(view: SyncView, projectId: string, estimate: number): boolean {
  const project = view.get('project', projectId);
  const team = project === undefined ? undefined : view.get('team', project.team_id);
  return team !== undefined && isEstimateOnScale(team.estimate_scale, estimate);
}

/**
 * The cycle an issue of `projectId` joins on getting an active status at `at`: the running one of a team that has cycles
 * and auto-add on, as the server adds it. `null` when nothing is added.
 */
function autoCycleOf(view: SyncView, projectId: string, at: string): string | null {
  const project = view.get('project', projectId);
  const team = project && view.get('team', project.team_id);
  if (!team?.cycles_enabled || !team.cycle_auto_add) return null;
  const today = utcDate(new Date(at));
  for (const cycle of view.rows('cycle')) {
    if (cycle.team_id === team.id && cycle.starts_on <= today && cycle.ends_on >= today) return cycle.id;
  }
  return null;
}

function labelRows(view: SyncView, issueId: string, labelId: string): SyncRow<'issue_label'>[] {
  const found: SyncRow<'issue_label'>[] = [];
  for (const row of view.issueLabels(issueId)) {
    if (row.label_id === labelId) found.push(row);
  }
  return found;
}

function addLabel(view: SyncView, issueId: string, labelId: string, mutationId: string, at: string): void {
  if (labelRows(view, issueId, labelId).length > 0) return;
  const added = view.get('label', labelId);
  // A group is never on an issue: the server refuses it.
  if (added?.is_group) return;
  // An issue has one label of a group: the new one takes the other's place, as on the server.
  const group = added?.parent_id;
  if (group) {
    const others = [...view.issueLabels(issueId)].filter((row) => view.get('label', row.label_id)?.parent_id === group);
    for (const row of others) view.delete('issue_label', row.id);
  }
  view.put('issue_label', {
    id: optimisticIssueLabelId(mutationId, labelId),
    issue_id: issueId,
    label_id: labelId,
    created_at: at,
  });
}

function relationRows(view: SyncView, key: IssueRelationKey): SyncRow<'issue_relation'>[] {
  const found: SyncRow<'issue_relation'>[] = [];
  for (const row of view.rows('issue_relation')) {
    if (row.issue_id === key.issue_id && row.related_issue_id === key.related_issue_id && row.type === key.type) {
      found.push(row);
    }
  }
  return found;
}

/** The reactions on one target (`commentId` `null` is the description), all of them or one person's one emoji. */
function reactionRows(
  view: SyncView,
  issueId: string,
  commentId: string | null,
  userId?: string,
  emoji?: string,
): SyncRow<'reaction'>[] {
  const found: SyncRow<'reaction'>[] = [];
  for (const row of view.rows('reaction')) {
    if (row.issue_id !== issueId || row.comment_id !== commentId) continue;
    if ((userId === undefined || row.user_id === userId) && (emoji === undefined || row.emoji === emoji)) {
      found.push(row);
    }
  }
  return found;
}

/** Marks the person's unseen markers as seen. */
function markSeen(view: SyncView, userId: string, at: string, issueId?: string): void {
  const unseen: SyncRow<'assignment_marker'>[] = [];
  for (const marker of view.rows('assignment_marker')) {
    if (marker.user_id !== userId || marker.assignment_seen_at !== null) continue;
    if (issueId === undefined || marker.issue_id === issueId) unseen.push(marker);
  }
  for (const marker of unseen) view.put('assignment_marker', { ...marker, assignment_seen_at: at });
}

/**
 * Sets `read_at` of the person's own notifications: `notificationId` alone, or, without it, every unread one **that the
 * Inbox shows** (#491): a type whose in-app switch is off is left alone, as on the server, because the person never
 * sees those rows and marking them read would stop their email digest. A named notification is always touched.
 */
function setRead(
  view: SyncView,
  userId: string,
  readAt: string | null,
  notificationId?: string,
  hiddenTypes: readonly string[] = [],
  snoozedAsOf?: string,
): void {
  const changed: SyncRow<'notification'>[] = [];
  for (const row of view.rows('notification')) {
    if (row.user_id !== userId || (notificationId !== undefined && row.id !== notificationId)) continue;
    if (hiddenTypes.includes(row.type)) continue;
    if (snoozedAsOf !== undefined && isSnoozed(row, snoozedAsOf)) continue;
    // Marking as read touches only unread ones, marking as unread only read ones: the same value is a no-op.
    if ((readAt === null) !== (row.read_at === null)) changed.push(row);
  }
  // One marked unread is back in the Inbox: the archive holds only what was dealt with.
  for (const row of changed) {
    view.put('notification', { ...row, read_at: readAt, ...(readAt === null && { archived_at: null }) });
  }
}

/** Whether the notification is snoozed at `at`: the Inbox leaves it out (#704). Times in one format compare as text. */
export function isSnoozed(row: Pick<SyncRow<'notification'>, 'snoozed_until'>, at: string): boolean {
  return row.snoozed_until !== null && row.snoozed_until > at;
}

/** The types the person's Inbox hides in the workspace: their in-app switch is off in the view (the queue before it included). */
function hiddenTypes(view: SyncView, userId: string, workspaceId: string) {
  const own: SyncRow<'notification_preference'>[] = [];
  for (const row of view.rows('notification_preference')) {
    if (row.user_id === userId && row.workspace_id === workspaceId) own.push(row);
  }
  return typesWithInAppOff(own);
}

/** An archived one is read and no longer snoozed. */
function archivedRow(row: SyncRow<'notification'>, at: string): SyncRow<'notification'> {
  return { ...row, archived_at: at, read_at: row.read_at ?? at, snoozed_until: null };
}

/**
 * What `delete_all` and `archive_all` act on: what the Inbox shows, so no hidden type, snoozed or archived row, no newer
 * than `before`, and only the read ones when asked. A list of its own, so the caller may change the rows.
 */
function shownUpTo(
  view: SyncView,
  userId: string,
  workspaceId: string,
  at: string,
  { before, read_only }: { before: string; read_only: boolean },
): SyncRow<'notification'>[] {
  const hidden: readonly string[] = hiddenTypes(view, userId, workspaceId);
  const rows: SyncRow<'notification'>[] = [];
  for (const row of view.rows('notification')) {
    if (row.user_id !== userId || hidden.includes(row.type) || isSnoozed(row, at) || row.archived_at !== null) continue;
    if (row.created_at > before || (read_only && row.read_at === null)) continue;
    rows.push(row);
  }
  return rows;
}

/** The person's own manual choice about an issue, if the view has one. */
function subscriptionOf(view: SyncView, userId: string, issueId: string): SyncRow<'issue_subscription'> | undefined {
  for (const row of view.rows('issue_subscription')) {
    if (row.user_id === userId && row.issue_id === issueId) return row;
  }
  return undefined;
}

/** `issue.subscribe` and `issue.unsubscribe`: the choice is a row, so the same one again is a no-op. */
function setSubscribed(
  view: SyncView,
  { userId, mutationId, at }: Pick<MutatorContext, 'userId' | 'mutationId' | 'at'>,
  issueId: string,
  subscribed: boolean,
): void {
  if (!view.get('issue', issueId)) return;
  const current = subscriptionOf(view, userId, issueId);
  if (!current) {
    view.put('issue_subscription', {
      id: optimisticNotificationSettingId(mutationId),
      user_id: userId,
      issue_id: issueId,
      subscribed,
      created_at: at,
    });
  } else if (current.subscribed !== subscribed) {
    view.put('issue_subscription', { ...current, subscribed });
  }
}

/** The statuses of the team that owns a project, as far as the copy holds them. */
function teamStatusesOf(view: SyncView, projectId: string): SyncRow<'team_status'>[] {
  const teamId = view.get('project', projectId)?.team_id;
  return [...view.rows('team_status')].filter((status) => status.team_id === teamId);
}

/**
 * The category and status an issue gets, as the server decides them: a `status_id` of the team wins over `status`;
 * without one an issue keeps its status inside the category, else gets the category's first.
 */
function statusAfter(
  view: SyncView,
  projectId: string,
  args: { status?: IssueStatus; status_id?: string },
  issue?: Pick<SyncRow<'issue'>, 'status' | 'status_id'>,
  fallback: IssueStatus = 'backlog',
): { status: IssueStatus; status_id: string | null } {
  const statuses = teamStatusesOf(view, projectId);
  const chosen = statuses.find((status) => status.id === args.status_id);
  if (chosen) return { status: chosen.category, status_id: chosen.id };
  const status = args.status ?? fallback;
  if (issue?.status === status) return { status, status_id: issue.status_id };
  return { status, status_id: statusOfIssue(statuses, { status })?.id ?? null };
}

/** The team that owns a project, as far as the copy holds it. */
function teamOf(view: SyncView, projectId: string): SyncRow<'team'> | undefined {
  const project = view.get('project', projectId);
  return project && view.get('team', project.team_id);
}

/**
 * Whether an issue `userId` creates in the project without naming a status waits in triage: the team has triage on and
 * the person is not one of its members, as the server decides it (docs/product/triage.md).
 */
export function startsInTriage(view: SyncView, projectId: string, userId: string): boolean {
  const team = teamOf(view, projectId);
  if (!team?.triage_enabled) return false;
  for (const member of view.rows('team_member')) {
    if (member.team_id === team.id && member.user_id === userId) return false;
  }
  return true;
}

/**
 * What the database does to an issue after its status or priority changed: the SLA of the team's rules, and no snooze
 * outside triage.
 */
function settleTriageAndSla(view: SyncView, before: IssueRow, at: string): void {
  const issue = view.get('issue', before.id);
  if (!issue || issue === before) return;
  const hours = slaHoursOf(teamOf(view, issue.project_id), issue.priority);
  view.put('issue', {
    ...issue,
    ...slaAfter(before, issue, hours, at),
    snoozed_until: issue.status === 'triage' ? issue.snoozed_until : null,
  });
}

/** A new comment brings a snoozed issue back to its queue. */
function wake(view: SyncView, issueId: string): void {
  const issue = view.get('issue', issueId);
  if (issue && issue.snoozed_until !== null) view.put('issue', { ...issue, snoozed_until: null });
}

/** Sets the status of an issue, as `issue.set_status` does. */
function setStatus(view: SyncView, issueId: string, args: { status: IssueStatus; status_id?: string }, at: string) {
  const issue = view.get('issue', issueId);
  if (!issue) return;
  const { status, status_id } = statusAfter(view, issue.project_id, args, issue);
  if (issue.status === status && issue.status_id === status_id) return;
  const started = CYCLE_ACTIVE_STATUSES.includes(status) && !CYCLE_ACTIVE_STATUSES.includes(issue.status);
  const cycleId = started && issue.cycle_id === null ? autoCycleOf(view, issue.project_id, at) : null;
  setIssueField(view, issueId, 'status', status, at);
  setIssueField(view, issueId, 'status_id', status_id, at);
  // As the database writes it: set on the way into Done, cleared on the way out.
  if (status !== issue.status) setIssueField(view, issueId, 'completed_at', status === 'done' ? at : null, at);
  if (cycleId) setIssueField(view, issueId, 'cycle_id', cycleId, at);
  if (!isClosedStatus(status) && issue.archived_at) {
    setIssueField(view, issueId, 'archived_at', null, at);
  }
  settleTriageAndSla(view, issue, at);
}

/** `issue_relation.add`: once, however it is named. */
function addRelation(
  view: SyncView,
  key: IssueRelationKey,
  { userId, workspaceId, mutationId, at }: Omit<MutatorContext, 'result'>,
): void {
  if (!view.get('issue', key.issue_id) || !view.get('issue', key.related_issue_id)) return;
  const canonical = canonicalIssueRelation(key);
  if (relationRows(view, canonical).length > 0) return;
  view.put('issue_relation', {
    id: optimisticIssueRelationId(mutationId),
    workspace_id: workspaceId,
    ...canonical,
    created_by: userId,
    created_at: at,
  });
}

/**
 * The mutators. They write only what the person sees change and the client can know: no Activity entries, aliases
 * or markers the server writes (those come with the next pull), no issue number until the result has it.
 */
export const optimisticMutators: OptimisticMutators = {
  // The documents (#710). A conflict with another person's change is the server's to say: the view shows the person's.
  'document.create': (view, args, { userId, workspaceId, at }) => {
    if (view.get('document', args.id)) return;
    const teamId = args.team_id ?? null;
    const projectId = args.project_id ?? null;
    if (args.parent_id) {
      const parent = view.get('document', args.parent_id);
      if (!parent || parent.team_id !== teamId || parent.project_id !== projectId) return;
      // One level too deep is refused by the server: showing it would let the person write text that is then lost.
      if (documentDepth((id) => view.get('document', id), parent.id) >= DOCUMENT_MAX_DEPTH) return;
    }
    view.put('document', {
      id: args.id,
      workspace_id: workspaceId,
      team_id: teamId,
      project_id: projectId,
      parent_id: args.parent_id ?? null,
      title: args.title,
      content: args.content ?? '',
      content_version: 0,
      creator_id: userId,
      updated_by: userId,
      icon: null,
      color: null,
      reactions: [],
      created_at: at,
      updated_at: at,
    });
  },
  'document.set_title': (view, args, { userId, at }) => {
    const document = view.get('document', args.document_id);
    if (!document || document.title === args.title) return;
    view.put('document', { ...document, title: args.title, updated_by: userId, updated_at: at });
  },
  'document.set_content': (view, args, { userId, at, result }) => {
    const document = view.get('document', args.document_id);
    if (!document || document.content === args.content) return;
    view.put('document', {
      ...document,
      content: args.content,
      content_version: result?.content_version ?? args.base_version + 1,
      updated_by: userId,
      updated_at: at,
    });
  },
  'document.set_appearance': (view, args) => {
    const document = view.get('document', args.document_id);
    if (!document) return;
    const icon = args.icon === undefined ? document.icon : args.icon;
    const color = args.color === undefined ? document.color : args.color;
    if (icon === document.icon && color === document.color) return;
    view.put('document', { ...document, icon, color });
  },
  'document.react': (view, { document_id, emoji, reacted }, { userId }) => {
    const document = view.get('document', document_id);
    const reactions = document && withReaction(document.reactions, userId, emoji, reacted);
    if (document && reactions) view.put('document', { ...document, reactions });
  },
  'document.delete': (view, args) => {
    const document = view.get('document', args.document_id);
    if (!document) return;
    const gone = new Set([document, ...documentDescendants(view.rows('document'), document.id)].map((row) => row.id));
    for (const comment of [...view.rows('document_comment')]) {
      if (gone.has(comment.document_id)) view.delete('document_comment', comment.id);
    }
    for (const id of gone) view.delete('document', id);
  },
  'document_comment.create': (view, args, { userId, workspaceId, at }) => {
    if (!view.get('document', args.document_id) || view.get('document_comment', args.id)) return;
    const parent = args.parent_id ? view.get('document_comment', args.parent_id) : undefined;
    if (args.parent_id && (!parent || parent.document_id !== args.document_id || parent.parent_id !== null)) return;
    view.put('document_comment', {
      id: args.id,
      workspace_id: workspaceId,
      document_id: args.document_id,
      parent_id: args.parent_id ?? null,
      author_id: userId,
      body: args.body,
      reactions: [],
      edited_at: null,
      resolved_at: null,
      resolved_by: null,
      created_at: at,
    });
  },
  'document_comment.edit': (view, args, { at }) => {
    const comment = view.get('document_comment', args.document_comment_id);
    if (!comment || comment.body === args.body) return;
    view.put('document_comment', { ...comment, body: args.body, edited_at: at });
  },
  'document_comment.delete': (view, args) => view.delete('document_comment', args.document_comment_id),
  'document_comment.set_resolved': (view, args, { userId, at }) => {
    const comment = view.get('document_comment', args.document_comment_id);
    if (!comment || comment.parent_id !== null || (comment.resolved_at !== null) === args.resolved) return;
    view.put('document_comment', {
      ...comment,
      resolved_at: args.resolved ? at : null,
      resolved_by: args.resolved ? userId : null,
    });
  },
  'document_comment.react': (view, { document_comment_id, emoji, reacted }, { userId }) => {
    const comment = view.get('document_comment', document_comment_id);
    const reactions = comment && withReaction(comment.reactions, userId, emoji, reacted);
    if (comment && reactions) view.put('document_comment', { ...comment, reactions });
  },
  'issue.create': (view, args, { userId, mutationId, at, result }) => {
    if (view.get('issue', args.id)) return;
    const fallback = startsInTriage(view, args.project_id, userId) ? 'triage' : 'backlog';
    const { status, status_id } = statusAfter(view, args.project_id, args, undefined, fallback);
    const priority = args.priority ?? 'none';
    const hours = slaHoursOf(teamOf(view, args.project_id), priority);
    view.put('issue', {
      id: args.id,
      project_id: args.project_id,
      number: result?.number ?? UNASSIGNED_ISSUE_NUMBER,
      title: args.title,
      description: args.description ?? '',
      description_version: 0,
      status,
      status_id,
      priority,
      ...slaAfter(null, { status, priority }, hours, at),
      snoozed_until: null,
      assignee_id: args.assignee_id ?? null,
      creator_id: userId,
      parent_id: args.parent_id ?? null,
      due_date: args.due_date ?? null,
      cycle_id:
        args.cycle_id != null
          ? canBeInCycle(view, args.project_id, args.cycle_id)
            ? args.cycle_id
            : null
          : CYCLE_ACTIVE_STATUSES.includes(status)
            ? autoCycleOf(view, args.project_id, at)
            : null,
      milestone_id:
        args.milestone_id != null &&
        !result?.milestone_dropped &&
        view.get('milestone', args.milestone_id)?.project_id === args.project_id
          ? args.milestone_id
          : null,
      completed_at: status === 'done' ? at : null,
      estimate:
        args.estimate != null && !result?.estimate_dropped && canEstimate(view, args.project_id, args.estimate)
          ? args.estimate
          : null,
      archived_at: null,
      created_at: args.created_at !== undefined && args.created_at < at ? args.created_at : at,
      updated_at: at,
    });
    for (const labelId of args.label_ids ?? []) addLabel(view, args.id, labelId, mutationId, at);
  },
  'issue.set_title': (view, args, { at }) => setIssueField(view, args.issue_id, 'title', args.title, at),
  'issue.set_description': (view, args, { at, result }) => {
    const issue = view.get('issue', args.issue_id);
    if (!issue || issue.description === args.description) return;
    view.put('issue', {
      ...issue,
      description: args.description,
      description_version: result?.description_version ?? args.base_version + 1,
      updated_at: at,
    });
  },
  // Reopening an archived issue takes it out of the archive, as the server does.
  'issue.set_status': (view, args, { at }) => setStatus(view, args.issue_id, args, at),
  'issue.set_priority': (view, args, { at }) => {
    const issue = view.get('issue', args.issue_id);
    if (!issue) return;
    setIssueField(view, args.issue_id, 'priority', args.priority, at);
    settleTriageAndSla(view, issue, at);
  },
  // Not `setIssueField`: a snooze leaves `updated_at`, as on the server.
  'issue.snooze': (view, args) => {
    const issue = view.get('issue', args.issue_id);
    if (issue?.status !== 'triage' || issue.snoozed_until === args.until) return;
    view.put('issue', { ...issue, snoozed_until: args.until });
  },
  'issue.mark_duplicate': (view, args, context) => {
    const key = { issue_id: args.issue_id, related_issue_id: args.duplicate_of_id, type: 'duplicate_of' as const };
    if (!view.get('issue', key.issue_id) || !view.get('issue', key.related_issue_id)) return;
    addRelation(view, key, context);
    setStatus(view, args.issue_id, { status: 'duplicate' }, context.at);
  },
  'issue.set_assignee': (view, args, { at }) => setIssueField(view, args.issue_id, 'assignee_id', args.assignee_id, at),
  'issue.add_label': (view, args, { mutationId, at }) => {
    if (!view.get('issue', args.issue_id)) return;
    addLabel(view, args.issue_id, args.label_id, mutationId, at);
  },
  'issue.remove_label': (view, args) => {
    for (const row of labelRows(view, args.issue_id, args.label_id)) view.delete('issue_label', row.id);
  },
  'issue.set_due_date': (view, args, { at }) => setIssueField(view, args.issue_id, 'due_date', args.due_date, at),
  'issue.set_parent': (view, args, { at }) => {
    if (args.parent_id !== null && !canBeParent(view, args.issue_id, args.parent_id)) return;
    setIssueField(view, args.issue_id, 'parent_id', args.parent_id, at);
  },
  'issue.set_cycle': (view, args, { at }) => {
    const issue = view.get('issue', args.issue_id);
    if (!issue) return;
    if (args.cycle_id !== null && !canBeInCycle(view, issue.project_id, args.cycle_id)) return;
    setIssueField(view, args.issue_id, 'cycle_id', args.cycle_id, at);
  },
  // A milestone of another project is `not_found` on the server, so the view never shows one.
  'issue.set_milestone': (view, args, { at }) => {
    const issue = view.get('issue', args.issue_id);
    if (!issue) return;
    if (args.milestone_id !== null && view.get('milestone', args.milestone_id)?.project_id !== issue.project_id) return;
    setIssueField(view, args.issue_id, 'milestone_id', args.milestone_id, at);
  },
  'issue.set_estimate': (view, args, { at }) => {
    const issue = view.get('issue', args.issue_id);
    if (!issue) return;
    if (args.estimate !== null && !canEstimate(view, issue.project_id, args.estimate)) return;
    setIssueField(view, args.issue_id, 'estimate', args.estimate, at);
  },
  // Only the issue leaves the view: the rows under it are never read without it. Its sub-issues lose their parent.
  'issue.delete': (view, args, { at }) => {
    if (!view.get('issue', args.issue_id)) return;
    const children = [...view.rows('issue')].filter((row) => row.parent_id === args.issue_id);
    for (const child of children) view.put('issue', { ...child, parent_id: null, updated_at: at });
    // Everything under the issue goes with it, as when the pull's `delete` arrives.
    for (const entity of [
      'comment',
      'reaction',
      'issue_label',
      'issue_git_link',
      'issue_github',
      'assignment_marker',
      'notification',
      'issue_reminder',
    ] as const) {
      for (const row of [...view.rows(entity)]) if (row.issue_id === args.issue_id) view.delete(entity, row.id);
    }
    for (const row of [...view.rows('issue_relation')]) {
      if (row.issue_id === args.issue_id || row.related_issue_id === args.issue_id)
        view.delete('issue_relation', row.id);
    }
    view.delete('issue', args.issue_id);
  },
  'issue.archive': (view, args, { at }) => {
    const issue = view.get('issue', args.issue_id);
    if (issue && !issue.archived_at) view.put('issue', { ...issue, archived_at: at, updated_at: at });
  },
  'issue.unarchive': (view, args, { at }) => {
    if (view.get('issue', args.issue_id)?.archived_at) setIssueField(view, args.issue_id, 'archived_at', null, at);
  },
  // A relation needs both issues in the view: one the person can't see is `not_found` on the server, and the dangling
  // rule drops the entry.
  'issue_relation.add': (view, args, context) => addRelation(view, args, context),
  'issue_relation.remove': (view, args) => {
    for (const row of relationRows(view, canonicalIssueRelation(args))) view.delete('issue_relation', row.id);
  },
  'comment.create': (view, args, { userId, at }) => {
    if (!view.get('issue', args.issue_id) || view.get('comment', args.id)) return;
    // A reply needs its thread: a first comment the view doesn't have, or a reply named as one, is refused by the server.
    const parent = args.parent_id ? view.get('comment', args.parent_id) : undefined;
    if (args.parent_id && (!parent || parent.issue_id !== args.issue_id || parent.parent_id !== null)) return;
    view.put('comment', {
      id: args.id,
      issue_id: args.issue_id,
      author_id: userId,
      body: args.body,
      edited_at: null,
      created_at: at,
      parent_id: args.parent_id ?? null,
      resolved_at: null,
      resolved_by: null,
      external_author: null,
    });
    wake(view, args.issue_id);
  },
  'comment.edit': (view, args, { at }) => {
    const comment = view.get('comment', args.comment_id);
    if (!comment || comment.body === args.body) return;
    view.put('comment', { ...comment, body: args.body, edited_at: at });
  },
  // The replies stay, under a first comment that is gone; its reactions go with it.
  'comment.delete': (view, args) => {
    const comment = view.get('comment', args.comment_id);
    view.delete('comment', args.comment_id);
    if (!comment) return;
    for (const row of reactionRows(view, comment.issue_id, comment.id)) view.delete('reaction', row.id);
  },
  'comment.set_resolved': (view, args, { userId, at }) => {
    const comment = view.get('comment', args.comment_id);
    if (!comment || comment.parent_id !== null || (comment.resolved_at !== null) === args.resolved) return;
    view.put('comment', {
      ...comment,
      resolved_at: args.resolved ? at : null,
      resolved_by: args.resolved ? userId : null,
    });
  },
  'reaction.add': (view, args, { userId, at }) => {
    const commentId = args.comment_id ?? null;
    if (!view.get('issue', args.issue_id) || (commentId !== null && !view.get('comment', commentId))) return;
    if (reactionRows(view, args.issue_id, commentId, userId, args.emoji).length > 0) return;
    view.put('reaction', {
      id: args.id,
      issue_id: args.issue_id,
      comment_id: commentId,
      user_id: userId,
      emoji: args.emoji,
      created_at: at,
    });
  },
  'reaction.remove': (view, args, { userId }) => {
    for (const row of reactionRows(view, args.issue_id, args.comment_id ?? null, userId, args.emoji)) {
      view.delete('reaction', row.id);
    }
  },
  'assignment.mark_seen': (view, args, { userId, at }) => markSeen(view, userId, at, args.issue_id),
  'assignment.mark_all_seen': (view, _args, { userId, at }) => markSeen(view, userId, at),
  'saved_view.create': (view, args, { userId, workspaceId, at }) => {
    if (view.get('saved_view', args.id)) return;
    view.put('saved_view', {
      id: args.id,
      user_id: userId,
      workspace_id: workspaceId,
      name: args.name,
      scope: args.scope,
      project_id: args.scope === 'project' ? args.project_id : null,
      team_id: args.scope === 'team' ? args.team_id : null,
      shared_with_team_id: null,
      filters: args.filters,
      layout: args.layout,
      display: null,
      created_at: at,
      updated_at: at,
    });
  },
  // A shared view is in the copy of the whole team, but only its creator changes it (P5): the server answers
  // `forbidden` to anybody else, so the view is left alone here.
  'saved_view.update': (view, args, { userId, at }) => {
    const saved = view.get('saved_view', args.saved_view_id);
    if (!saved || saved.user_id !== userId) return;
    view.put('saved_view', {
      ...saved,
      name: args.name ?? saved.name,
      filters: args.filters ?? saved.filters,
      layout: args.layout ?? saved.layout,
      updated_at: at,
    });
  },
  'saved_view.set_display': (view, args, { userId, at }) => {
    const saved = view.get('saved_view', args.saved_view_id);
    if (!saved || saved.user_id !== userId) return;
    view.put('saved_view', { ...saved, display: args.display, updated_at: at });
  },
  'saved_view.delete': (view, args, { userId }) => {
    if (view.get('saved_view', args.saved_view_id)?.user_id === userId) view.delete('saved_view', args.saved_view_id);
  },
  // Only the person's own view, and only the team it belongs to: what the server accepts. Anything else the server
  // answers `forbidden`, `not_found` or `validation_failed`, so the view is left alone here (#444).
  'saved_view.set_sharing': (view, args, { userId, at }) => {
    const saved = view.get('saved_view', args.saved_view_id);
    if (!saved || saved.user_id !== userId) return;
    if (args.team_id !== null && args.team_id !== savedViewTeamId(view, saved)) return;
    if (saved.shared_with_team_id === args.team_id) return;
    view.put('saved_view', { ...saved, shared_with_team_id: args.team_id, updated_at: at });
  },
  'dashboard.create': (view, args, { userId, workspaceId, at }) => {
    if (view.get('dashboard', args.id)) return;
    view.put('dashboard', {
      id: args.id,
      workspace_id: workspaceId,
      user_id: userId,
      name: args.name,
      shared_with_team_id: null,
      charts: args.charts,
      created_at: at,
      updated_at: at,
    });
  },
  // A shared dashboard is in the copy of the whole team, but only its creator changes it, as with a saved view.
  'dashboard.rename': (view, args, { userId, at }) => {
    const own = ownDashboard(view, args.dashboard_id, userId);
    if (own) view.put('dashboard', { ...own, name: args.name, updated_at: at });
  },
  'dashboard.add_chart': (view, args, { userId, at }) => {
    const own = ownDashboard(view, args.dashboard_id, userId);
    if (!own || own.charts.includes(args.chart) || own.charts.length >= DASHBOARD_MAX_CHARTS) return;
    view.put('dashboard', { ...own, charts: [...own.charts, args.chart], updated_at: at });
  },
  'dashboard.remove_chart': (view, args, { userId, at }) => {
    const own = ownDashboard(view, args.dashboard_id, userId);
    if (!own?.charts.includes(args.chart)) return;
    view.put('dashboard', { ...own, charts: own.charts.filter((chart) => chart !== args.chart), updated_at: at });
  },
  'dashboard.set_sharing': (view, args, { userId, at }) => {
    const own = ownDashboard(view, args.dashboard_id, userId);
    if (!own || own.shared_with_team_id === args.team_id) return;
    view.put('dashboard', { ...own, shared_with_team_id: args.team_id, updated_at: at });
  },
  'dashboard.delete': (view, args, { userId }) => {
    if (ownDashboard(view, args.dashboard_id, userId)) view.delete('dashboard', args.dashboard_id);
  },
  // Notifications: only the person's own rows, and only the ones the view has: a notification the person can't see is
  // not in it, and the server answers `not_found` for it.
  'notification.mark_read': (view, args, { userId, at }) => setRead(view, userId, at, args.notification_id),
  'notification.mark_unread': (view, args, { userId }) => setRead(view, userId, null, args.notification_id),
  // Only what the Inbox shows: a type with in-app off stays unread, as on the server (#491).
  'notification.mark_all_read': (view, _args, { userId, workspaceId, at }) =>
    setRead(view, userId, at, undefined, hiddenTypes(view, userId, workspaceId), at),
  'notification.snooze': (view, args, { userId }) => {
    const row = view.get('notification', args.notification_id);
    if (row?.user_id !== userId) return;
    // A snoozed one comes back unread.
    const readAt = args.until === null ? row.read_at : null;
    const archivedAt = args.until === null ? row.archived_at : null;
    if (row.snoozed_until === args.until && row.read_at === readAt && row.archived_at === archivedAt) return;
    view.put('notification', { ...row, snoozed_until: args.until, read_at: readAt, archived_at: archivedAt });
  },
  'notification.set_archived': (view, args, { userId, at }) => {
    const row = view.get('notification', args.notification_id);
    if (row?.user_id !== userId || (row.archived_at !== null) === args.archived) return;
    view.put('notification', args.archived ? archivedRow(row, at) : { ...row, archived_at: null });
  },
  // Only what the Inbox shows, as `delete_all`.
  'notification.archive_all': (view, args, { userId, workspaceId, at }) => {
    for (const row of shownUpTo(view, userId, workspaceId, at, args)) {
      view.put('notification', archivedRow(row, at));
    }
  },
  'notification.delete': (view, args, { userId }) => {
    if (view.get('notification', args.notification_id)?.user_id === userId) {
      view.delete('notification', args.notification_id);
    }
  },
  // Only what the Inbox shows, as on the server: a hidden type and a snoozed row stay.
  'notification.delete_all': (view, args, { userId, workspaceId, at }) => {
    for (const row of shownUpTo(view, userId, workspaceId, at, args)) view.delete('notification', row.id);
  },
  'issue.set_reminder': (view, args, { userId, workspaceId, mutationId, at }) => {
    const current = [...view.rows('issue_reminder')].find(
      (row) => row.user_id === userId && row.issue_id === args.issue_id,
    );
    if (args.remind_at === null) {
      if (current) view.delete('issue_reminder', current.id);
    } else if (current) {
      if (current.remind_at !== args.remind_at) view.put('issue_reminder', { ...current, remind_at: args.remind_at });
    } else if (view.get('issue', args.issue_id)) {
      view.put('issue_reminder', {
        id: optimisticNotificationSettingId(mutationId),
        workspace_id: workspaceId,
        user_id: userId,
        issue_id: args.issue_id,
        remind_at: args.remind_at,
        created_at: at,
      });
    }
  },
  'issue.subscribe': (view, args, context) => setSubscribed(view, context, args.issue_id, true),
  'issue.unsubscribe': (view, args, context) => setSubscribed(view, context, args.issue_id, false),
  'notification_preference.set': (view, args, { userId, workspaceId, mutationId }) => {
    let current: SyncRow<'notification_preference'> | undefined;
    for (const row of view.rows('notification_preference')) {
      if (row.user_id === userId && row.workspace_id === workspaceId && row.type === args.type) current = row;
    }
    const next = notificationPreferenceOf(args.type, {
      in_app: args.in_app ?? current?.in_app,
      email: args.email ?? current?.email,
    });
    if (current) {
      if (current.in_app === next.in_app && current.email === next.email) return;
      view.put('notification_preference', { ...current, ...next });
      return;
    }
    view.put('notification_preference', {
      id: optimisticNotificationSettingId(mutationId),
      workspace_id: workspaceId,
      user_id: userId,
      type: args.type,
      ...next,
    });
  },
  // One row per person and status; the same value again is a no-op, as on the server (#449).
  'preference.set_group_collapsed': (view, args, { userId, workspaceId, mutationId }) => {
    let current: SyncRow<'group_collapse'> | undefined;
    for (const row of view.rows('group_collapse')) {
      if (row.user_id === userId && row.workspace_id === workspaceId && row.status === args.status) current = row;
    }
    if (current) {
      if (current.collapsed === args.collapsed) return;
      view.put('group_collapse', { ...current, collapsed: args.collapsed });
      return;
    }
    view.put('group_collapse', {
      id: optimisticGroupCollapseId(mutationId),
      workspace_id: workspaceId,
      user_id: userId,
      status: args.status,
      collapsed: args.collapsed,
    });
  },
  // The favorites (#699). Adding one that is there, or past the limit, and removing one that isn't are no-ops.
  'favorite.add': (view, { kind, target_id }, { userId, workspaceId, mutationId }) => {
    const mine = favoritesOf(view, userId, workspaceId);
    if (mine.length >= FAVORITE_LIMIT || mine.some((row) => row.kind === kind && row.target_id === target_id)) return;
    view.put('favorite', {
      id: optimisticFavoriteId(mutationId),
      workspace_id: workspaceId,
      user_id: userId,
      kind,
      target_id,
      position: mine.reduce((last, row) => Math.max(last, row.position), 0) + 1,
    });
  },
  'favorite.remove': (view, { kind, target_id }, { userId, workspaceId }) => {
    for (const row of favoritesOf(view, userId, workspaceId)) {
      if (row.kind === kind && row.target_id === target_id) view.delete('favorite', row.id);
    }
  },
  'favorite.move': (view, args, { userId, workspaceId }) => {
    const ordered = reorderFavorites(favoritesOf(view, userId, workspaceId), args);
    ordered?.forEach((row, index) => {
      if (row.position !== index + 1) view.put('favorite', { ...row, position: index + 1 });
    });
  },
};
