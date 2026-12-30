/**
 * Selectors: pure functions of a `Query`, which records the topics they read. A `Selection` caches the result until
 * one of those topics changes, so a component re-renders only when its own data did.
 */
import {
  type CycleCounts,
  type CycleDay,
  type CycleSlice,
  cycleBreakdown,
  cycleCounts,
  cycleDays,
  cycleStanding,
  type HistoryIssue,
  type IssueRelationSide,
  type IssueStatus,
  isClosedStatus,
  isDroppedStatus,
  issuePrioritySchema,
  issueRelationSide,
  issueStatusSchema,
  namedSlices,
  otherIssueOfRelation,
  PROJECT_PREFIX_PATTERN,
  type SyncEntity,
  type SyncRow,
  VELOCITY_CYCLES,
  type Velocity,
  velocityOf,
} from '@thrustq/shared';
import { filterContext } from '../filters/clock';
import { compileFilters, type IssueFilters, isFiltering } from '../filters/model';
import { issueKey } from '../issue/issue-key';
import type { IssueRefs } from '../markdown/issue-refs';
import { routes } from '../routes';
import { selectIssueStatusRow } from '../status/team-statuses';
import { compareTriage } from '../triage/model';
import {
  compareIssues,
  entityTopic,
  type GroupIndexName,
  indexTopic,
  numberKey,
  rowTopic,
  type UniqueIndexName,
} from './indexes';
import { PARTIAL_TOPIC, STATUS_TOPIC, type Store, type StoreStatus } from './store';

/** Reads from the store, remembering each topic read and its version. */
export class Query {
  readonly deps = new Map<string, number>();

  constructor(private readonly store: Store) {}

  private track(topic: string): void {
    if (!this.deps.has(topic)) this.deps.set(topic, this.store.version(topic));
  }

  /** The person whose copy the store holds, or `null` before it is loaded. */
  viewerId(): string | null {
    return this.store.viewerId;
  }

  status(): StoreStatus {
    this.track(STATUS_TOPIC);
    return this.store.status;
  }

  /** Whether comments, Activity and old IDs are still being read from the local database (`Store.partial`). */
  partial(): boolean {
    this.track(PARTIAL_TOPIC);
    return this.store.partial;
  }

  row<E extends SyncEntity>(entity: E, id: string): SyncRow<E> | undefined {
    this.track(rowTopic(entity, id));
    return this.store.row(entity, id);
  }

  /**
   * A row as the last pull left it, without the changes still queued; `undefined` for one that only exists as a queued
   * change. It watches the visible row.
   */
  confirmedRow<E extends SyncEntity>(entity: E, id: string): SyncRow<E> | undefined {
    this.track(rowTopic(entity, id));
    return this.store.confirmed[entity].get(id) as SyncRow<E> | undefined;
  }

  /** Every visible row of an entity; any change to any of them is a change. For small tables and search. */
  rows<E extends SyncEntity>(entity: E): readonly SyncRow<E>[] {
    this.track(entityTopic(entity));
    return this.store.rows(entity);
  }

  /** The IDs in a group, in the index's order. Changes when membership or order does, not with other fields. */
  ids(index: GroupIndexName, key: string): readonly string[] {
    this.track(indexTopic(index, key));
    return this.store.groupIds(index, key);
  }

  lookup(index: UniqueIndexName, key: string): string | undefined {
    this.track(indexTopic(index, key));
    return this.store.unique(index, key);
  }

  /**
   * A row without depending on it. Only for fields the index of the IDs it came from already watches (e.g. sorting
   * issues by priority), so a change to them reaches the selector through the index.
   */
  peek<E extends SyncEntity>(entity: E, id: string): SyncRow<E> | undefined {
    return this.store.row(entity, id);
  }

  /** `confirmedRow` without depending on the row, for a selector that already reads the whole table (`rows`). */
  peekConfirmed<E extends SyncEntity>(entity: E, id: string): SyncRow<E> | undefined {
    return this.store.confirmed[entity].get(id) as SyncRow<E> | undefined;
  }
}

/** Equal results keep the previous one, so `useSyncExternalStore` sees no change: arrays and plain objects, 3 deep. */
export function sameResult(a: unknown, b: unknown, depth = 3): boolean {
  if (Object.is(a, b)) return true;
  if (depth === 0 || a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a)) {
    return Array.isArray(b) && a.length === b.length && a.every((value, i) => sameResult(value, b[i], depth - 1));
  }
  if (
    Array.isArray(b) ||
    Object.getPrototypeOf(a) !== Object.prototype ||
    Object.getPrototypeOf(b) !== Object.prototype
  ) {
    return false;
  }
  const keys = Object.keys(a);
  const other = b as Record<string, unknown>;
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => sameResult((a as Record<string, unknown>)[key], other[key], depth - 1))
  );
}

/**
 * One selector over one store, in the shape `useSyncExternalStore` wants. `getSnapshot` returns the same value until
 * a topic the selector read changes and the new result differs.
 */
export class Selection<T> {
  private value: T | undefined;
  private deps: Map<string, number> | null = null;
  private listener: (() => void) | null = null;
  private readonly subscriber = { notify: () => this.listener?.() };

  constructor(
    private readonly store: Store,
    private readonly select: (query: Query) => T,
    private readonly isEqual: (a: T, b: T) => boolean = sameResult,
  ) {}

  private fresh(): boolean {
    if (!this.deps) return false;
    for (const [topic, version] of this.deps) if (this.store.version(topic) !== version) return false;
    return true;
  }

  getSnapshot = (): T => {
    if (this.fresh()) return this.value as T;
    const query = new Query(this.store);
    const next = this.select(query);
    const previous = this.deps;
    this.deps = query.deps;
    if (this.listener) {
      if (previous) this.store.unwatch(this.subscriber, previous.keys());
      this.store.watch(this.subscriber, this.deps.keys());
    }
    if (previous === null || !this.isEqual(this.value as T, next)) this.value = next;
    return this.value as T;
  };

  subscribe = (listener: () => void): (() => void) => {
    this.listener = listener;
    if (this.deps) this.store.watch(this.subscriber, this.deps.keys());
    return () => {
      this.listener = null;
      if (this.deps) this.store.unwatch(this.subscriber, this.deps.keys());
    };
  };
}

/** Issue list groups: active work first (glossary, Statuses). */
export const LIST_STATUS_ORDER = [
  'triage',
  'in_progress',
  'in_review',
  'todo',
  'backlog',
  'done',
  'canceled',
  'duplicate',
] as const satisfies readonly IssueStatus[];

/** What a team's, a project's and a cycle's list and board show: an issue in triage waits in the team's triage queue. */
const TEAM_STATUS_ORDER = LIST_STATUS_ORDER.filter((status) => status !== 'triage');

/** What progress counts: not what nobody will do (Canceled, Duplicate), nor what the team hasn't accepted (Triage). */
const countsInProgress = (status: IssueStatus) => status !== 'triage' && !isDroppedStatus(status);

/** The statuses of a list of `scope`: a person's own issues keep the ones in triage. */
export const listOrderOf = (scope: IssueScope): readonly IssueStatus[] =>
  'assigneeId' in scope || 'tab' in scope ? LIST_STATUS_ORDER : TEAM_STATUS_ORDER;

/** Board columns, pickers and filters: workflow order. */
export const WORKFLOW_STATUS_ORDER: readonly IssueStatus[] = issueStatusSchema.options;

export type PersonTab = 'created' | 'subscribed' | 'activity';

/** Whose issues a list or board shows. */
export type IssueScope =
  | { projectId: string }
  /** `viewerId`: leave out the team's projects that person can't see, even if the copy holds them (like the sidebar). */
  | { teamId: string; viewerId?: string }
  | { assigneeId: string }
  /** The other tabs of My issues (#704): what `userId` created, is subscribed to, or has acted on. */
  | { tab: PersonTab; userId: string }
  /**
   * The issues in one cycle, whichever project of its team they are in. `viewerId`: leave out the issues of projects that
   * person can't see (a private project they are not in), even if the copy holds them: the cycle's list, board and
   * progress count only what the person can see (P2, the permission rule).
   */
  | { cycleId: string; viewerId?: string };

/** A list group or a board column: issue IDs by priority, then newest. */
export type IssueGroup = { status: IssueStatus; issueIds: readonly string[] };

function mergeIssueIds(query: Query, lists: readonly (readonly string[])[]): readonly string[] {
  const nonEmpty = lists.filter((ids) => ids.length > 0);
  if (nonEmpty.length <= 1) return nonEmpty[0] ?? [];
  const row = (id: string) => query.peek('issue', id) as SyncRow<'issue'>;
  return nonEmpty.flat().sort((a, b) => compareIssues(row(a), row(b)));
}

/** A team's projects whose issues its list shows: the ones in the copy, and visible to `viewerId` when given. */
function teamProjectIds(query: Query, scope: { teamId: string; viewerId?: string }): readonly string[] {
  const ids = query.ids('projectsByTeam', scope.teamId);
  const { viewerId } = scope;
  if (!viewerId) return ids;
  const role = selectWorkspaceRole(query, viewerId);
  return ids.filter((projectId) => {
    const project = query.row('project', projectId);
    return project !== undefined && canSeeProject(query, project, viewerId, role);
  });
}

/**
 * A filter that keeps the issues of a cycle sitting in a project `viewerId` can see: the same second check the team's list
 * makes (`teamProjectIds`), since the server sends only visible issues but a stale copy may hold more. The role is read
 * once and each project once per filter. Without a `viewerId` it keeps everything.
 */
function cycleVisibility(query: Query, viewerId: string | undefined): (ids: readonly string[]) => readonly string[] {
  if (!viewerId) return (ids) => ids;
  const role = selectWorkspaceRole(query, viewerId);
  const seen = new Map<string, boolean>();
  const visible = (projectId: string) => {
    let known = seen.get(projectId);
    if (known === undefined) {
      const project = query.row('project', projectId);
      known = project !== undefined && canSeeProject(query, project, viewerId, role);
      seen.set(projectId, known);
    }
    return known;
  };
  return (ids) => {
    const kept = ids.filter((id) => visible((query.peek('issue', id) as SyncRow<'issue'>).project_id));
    return kept.length === ids.length ? ids : kept;
  };
}

/** The IDs of an issue's labels, reading the links it has: only for a label filter. */
function issueLabelIds(query: Query, issueId: string): string[] {
  const ids: string[] = [];
  for (const linkId of query.ids('labelsByIssue', issueId)) {
    const link = query.row('issue_label', linkId);
    if (link) ids.push(link.label_id);
  }
  return ids;
}

/**
 * Keeps the IDs of the issues that pass the filters, in their order (#198). It reads each issue's row (so a change to
 * the fields the filters look at recomputes the result, and a change to any other field doesn't reach the list), and
 * its labels only for a label filter. With no filter it returns the IDs as they are.
 */
function filterIssueIds(query: Query, ids: readonly string[], filters: IssueFilters | undefined): readonly string[] {
  if (!filters || !isFiltering(filters) || ids.length === 0) return ids;
  const passes = compileFilters(filters, filterContext(query));
  return ids.filter((id) => {
    const issue = query.row('issue', id);
    return issue !== undefined && passes(issue, () => issueLabelIds(query, id));
  });
}

/** Whether an issue passes the filters, for a caller that has the issue row: made once, run over many. */
export function issueFilterTest(query: Query, filters: IssueFilters): (issue: SyncRow<'issue'>) => boolean {
  if (!isFiltering(filters)) return () => true;
  const passes = compileFilters(filters, filterContext(query));
  return (issue) => passes(issue, () => issueLabelIds(query, issue.id));
}

/**
 * Issues of a project, a team (all its projects in the local copy) or an assignee, one group per status in `order`,
 * empty groups included, narrowed by `filters` when given (#198): a filtered board keeps every column, a filtered list
 * hides the empty groups. Each group reads its own index entry: no scan of all issues.
 */
export function selectIssueGroups(
  query: Query,
  scope: IssueScope,
  order: readonly IssueStatus[] = listOrderOf(scope),
  filters?: IssueFilters,
): IssueGroup[] {
  return unfilteredGroups(query, scope, order).map((group) => {
    const issueIds = filterIssueIds(query, group.issueIds, filters);
    return issueIds === group.issueIds ? group : { status: group.status, issueIds };
  });
}

/** How many issues of a scope pass the filters, in every status: whether the filters hide them all (F11, no results). */
export function selectScopeMatchCount(query: Query, scope: IssueScope, filters: IssueFilters): number {
  return selectIssueGroups(query, scope, listOrderOf(scope), filters).reduce(
    (sum, group) => sum + group.issueIds.length,
    0,
  );
}

/**
 * The issues of one person's tab, not archived. "Subscribed" follows the rule of the Subscribe button and of the
 * notifications (`lib/notification/subscription.ts`): created, assigned, commented or a manual subscribe, minus a
 * manual unsubscribe. "Activity" is what they changed or commented on.
 */
function personIssueIds(query: Query, userId: string, tab: 'subscribed' | 'activity'): Set<string> {
  const ids = new Set<string>();
  for (const commentId of query.ids('commentsByAuthor', userId)) {
    const comment = query.peek('comment', commentId);
    if (comment) ids.add(comment.issue_id);
  }
  if (tab === 'activity') {
    for (const eventId of query.ids('activityByActor', userId)) {
      const event = query.peek('activity_event', eventId);
      if (event) ids.add(event.issue_id);
    }
    return ids;
  }
  for (const status of LIST_STATUS_ORDER) {
    for (const id of query.ids('issuesByCreatorStatus', `${userId}:${status}`)) ids.add(id);
    for (const id of query.ids('issuesByAssigneeStatus', `${userId}:${status}`)) ids.add(id);
  }
  for (const rowId of query.ids('subscriptionsByUser', userId)) {
    // `row`: a subscribe is flipped in place.
    const row = query.row('issue_subscription', rowId);
    if (row?.subscribed) ids.add(row.issue_id);
    else if (row) ids.delete(row.issue_id);
  }
  return ids;
}

function personGroups(
  query: Query,
  { userId, tab }: { userId: string; tab: PersonTab },
  order: readonly IssueStatus[],
): IssueGroup[] {
  if (tab === 'created') {
    return order.map((status) => ({ status, issueIds: query.ids('issuesByCreatorStatus', `${userId}:${status}`) }));
  }
  const rows: SyncRow<'issue'>[] = [];
  for (const id of personIssueIds(query, userId, tab)) {
    const issue = query.row('issue', id);
    if (issue && !issue.archived_at) rows.push(issue);
  }
  rows.sort(compareIssues);
  return order.map((status) => ({
    status,
    issueIds: rows.filter((issue) => issue.status === status).map((issue) => issue.id),
  }));
}

function unfilteredGroups(query: Query, scope: IssueScope, order: readonly IssueStatus[]): IssueGroup[] {
  if ('tab' in scope) return personGroups(query, scope, order);
  if ('projectId' in scope) {
    return order.map((status) => ({
      status,
      issueIds: query.ids('issuesByProjectStatus', `${scope.projectId}:${status}`),
    }));
  }
  if ('assigneeId' in scope) {
    return order.map((status) => ({
      status,
      issueIds: query.ids('issuesByAssigneeStatus', `${scope.assigneeId}:${status}`),
    }));
  }
  if ('cycleId' in scope) {
    const visible = cycleVisibility(query, scope.viewerId);
    return order.map((status) => ({
      status,
      issueIds: visible(query.ids('issuesByCycleStatus', `${scope.cycleId}:${status}`)),
    }));
  }
  const projects = teamProjectIds(query, scope);
  return order.map((status) => ({
    status,
    issueIds: mergeIssueIds(
      query,
      projects.map((projectId) => query.ids('issuesByProjectStatus', `${projectId}:${status}`)),
    ),
  }));
}

/** An issue found by a key such as `WEB-42`; `moved` when the key is an old one (search shows "moved to"). */
export type IssueByKey = { issue: SyncRow<'issue'>; moved: boolean };

/** Splits `WEB-42` (any case) into prefix and number; `null` when it isn't an issue key. */
export function parseIssueKey(key: string): { prefix: string; number: number } | null {
  const match = /^([A-Za-z]+)-(\d{1,9})$/.exec(key.trim());
  if (!match?.[1] || !match[2]) return null;
  const prefix = match[1].toUpperCase();
  const number = Number(match[2]);
  if (!PROJECT_PREFIX_PATTERN.test(prefix) || number < 1) return null;
  return { prefix, number };
}

/** Resolves an issue key, current or old, through two map lookups. */
export function selectIssueByKey(query: Query, key: string): IssueByKey | null {
  const parsed = parseIssueKey(key);
  if (!parsed) return null;
  const projectId = query.lookup('projectByPrefix', parsed.prefix);
  if (!projectId) return null;
  const ref = numberKey(projectId, parsed.number);
  const currentId = query.lookup('issueByNumber', ref);
  if (currentId) {
    const issue = query.row('issue', currentId);
    return issue ? { issue, moved: false } : null;
  }
  const aliasId = query.lookup('aliasByNumber', ref);
  const alias = aliasId ? query.row('issue_alias', aliasId) : undefined;
  const issue = alias ? query.row('issue', alias.issue_id) : undefined;
  return issue ? { issue, moved: true } : null;
}

const byName = (a: { name: string; id: string }, b: { name: string; id: string }) =>
  a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1);

/** The teams a person is in, by name: the sidebar. */
export function selectTeamsOf(query: Query, userId: string): SyncRow<'team'>[] {
  const teams: SyncRow<'team'>[] = [];
  for (const memberId of query.ids('teamMembersByUser', userId)) {
    const member = query.row('team_member', memberId);
    const team = member && query.row('team', member.team_id);
    if (team) teams.push(team);
  }
  return teams.sort(byName);
}

/**
 * The person's own personal saved views by name (F19): the ones they have not shared with a team. The copy holds other
 * people's views too, shared with a team (#444), so the owner is checked here.
 */
export function selectSavedViews(query: Query, userId: string): SyncRow<'saved_view'>[] {
  return query
    .rows('saved_view')
    .filter((row) => row.user_id === userId && row.shared_with_team_id === null)
    .sort(byName);
}

/** A view shared with a team, and the team (#444, P5). */
export type TeamView = { view: SyncRow<'saved_view'>; team: SyncRow<'team'> };

/** The dashboards the person made, personal or shared, the first made first (#777). */
export function selectOwnDashboards(query: Query, userId: string): SyncRow<'dashboard'>[] {
  return query
    .rows('dashboard')
    .filter((row) => row.user_id === userId)
    .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
}

/** Somebody else's dashboard shared with a team the person sees, and the team (#777). */
export type TeamDashboard = { dashboard: SyncRow<'dashboard'>; team: SyncRow<'team'> };

export function selectTeamDashboards(query: Query, userId: string): TeamDashboard[] {
  const found: TeamDashboard[] = [];
  for (const dashboard of query.rows('dashboard')) {
    if (dashboard.user_id === userId || dashboard.shared_with_team_id === null) continue;
    const team = selectTeamOfPerson(query, dashboard.shared_with_team_id, userId);
    if (team) found.push({ dashboard, team });
  }
  return found.sort((a, b) => byName(a.dashboard, b.dashboard));
}

/**
 * The views shared with a team the person sees, by name: the sidebar's "Team views". The person's own shared views are
 * here too, not under "Saved views". A person sees the teams they are in, and an owner every team; the server sends
 * no other, and the check is the second guard. A view of a project also needs the project to be one the person sees.
 */
export function selectTeamViews(query: Query, userId: string): TeamView[] {
  const role = selectWorkspaceRole(query, userId);
  const views: TeamView[] = [];
  for (const view of query.rows('saved_view')) {
    if (view.shared_with_team_id === null) continue;
    const team = selectTeamOfPerson(query, view.shared_with_team_id, userId);
    if (!team) continue;
    if (view.project_id !== null) {
      const project = query.row('project', view.project_id);
      if (!project || !canSeeProject(query, project, userId, role)) continue;
    }
    views.push({ view, team });
  }
  return views.sort((a, b) => byName(a.view, b.view));
}

/** Every team in the local copy by name: the person's own, and every other one when they own the workspace. */
export function selectTeams(query: Query): SyncRow<'team'>[] {
  return [...query.rows('team')].sort(byName);
}

/**
 * Who holds a project prefix in the workspace (D4), for the taken-prefix error: the project's name, or the team's for
 * its Triage project, whose name ("Triage") says nothing. Archived projects hold theirs too. `undefined` when free.
 */
export function selectPrefixHolder(query: Query, prefix: string): string | undefined {
  const projectId = query.lookup('projectByPrefix', prefix.toUpperCase());
  const project = projectId ? query.row('project', projectId) : undefined;
  if (!project) return undefined;
  const team = query.row('team', project.team_id);
  return team && team.default_project_id === project.id ? team.name : project.name;
}

/** The workspace row, once the first sync brought it. */
export function selectWorkspace(query: Query, workspaceId: string): SyncRow<'workspace'> | undefined {
  return query.row('workspace', workspaceId);
}

/** A directory entry: a person's name and email. Former members stay in it, so their comments keep a name. */
export function selectUser(query: Query, userId: string): SyncRow<'user'> | undefined {
  return query.row('user', userId);
}

/** Who wrote a comment: the name to show, and whether they have left the workspace (D9). `null` before the directory arrives. */
export type CommentAuthor = { name: string; former: boolean };

export function selectCommentAuthor(query: Query, userId: string): CommentAuthor | null {
  const user = query.row('user', userId);
  if (!user) return null;
  const membershipId = query.lookup('workspaceMemberByUser', userId);
  const membership = membershipId ? query.row('workspace_member', membershipId) : undefined;
  return { name: personLabel(user), former: membership?.removed_at != null };
}

/** One emoji on a comment or on a description: how many used it, who, and whether the person looking did. */
export type ReactionGroup = {
  readonly emoji: string;
  readonly count: number;
  readonly mine: boolean;
  readonly names: readonly string[];
};

/** The reactions on a comment, or with the issue's ID on its description, in the order the emoji were first used. */
export function selectReactionGroups(query: Query, targetId: string, myId: string | null): ReactionGroup[] {
  const rows = query.ids('reactionsByTarget', targetId).flatMap((id) => query.row('reaction', id) ?? []);
  return groupReactions(query, rows, myId);
}

/** The reactions on a project update (#775), or with a comment's ID on that comment of it. */
export function selectUpdateReactionGroups(query: Query, targetId: string, myId: string | null): ReactionGroup[] {
  const rows = query
    .ids('updateReactionsByTarget', targetId)
    .flatMap((id) => query.row('project_update_reaction', id) ?? []);
  return groupReactions(query, rows, myId);
}

function groupReactions(
  query: Query,
  rows: readonly { emoji: string; user_id: string }[],
  myId: string | null,
): ReactionGroup[] {
  const groups = new Map<string, { emoji: string; count: number; mine: boolean; names: string[] }>();
  for (const row of rows) {
    const group = groups.get(row.emoji) ?? { emoji: row.emoji, count: 0, mine: false, names: [] };
    groups.set(row.emoji, group);
    group.count += 1;
    group.mine ||= row.user_id === myId;
    group.names.push(selectCommentAuthor(query, row.user_id)?.name ?? 'Unknown member');
  }
  return [...groups.values()];
}

/**
 * The current name of each person of `userIds` the copy knows, by id; one the directory has no entry for is left out
 * (a mention of them shows "Unknown person"). A former member keeps their name.
 */
export function selectMentionNames(query: Query, userIds: readonly string[]): Record<string, string> {
  const names: Record<string, string> = {};
  for (const id of userIds) {
    const user = query.row('user', id);
    if (user) names[id] = personLabel(user);
  }
  return names;
}

/**
 * What the links of a text to issues show (#698): for each key the copy knows, the issue's status, title and address.
 * An old key of a moved issue leads to where it lives now. A key nobody knows is not in the answer, nor one of an issue
 * the person can't see, even if the copy still holds it (as in the search).
 */
export function selectIssueRefs(query: Query, keys: readonly string[], userId: string): IssueRefs {
  const refs: Record<string, IssueRefs[string]> = {};
  const role = selectWorkspaceRole(query, userId);
  if (role === null) return refs;
  for (const key of keys) {
    const issue = selectIssueByKey(query, key)?.issue;
    const project = issue && query.row('project', issue.project_id);
    const workspace = project && query.row('workspace', project.workspace_id);
    if (!issue || !project || !workspace || !canSeeProject(query, project, userId, role)) continue;
    const row = selectIssueStatusRow(query, issue);
    refs[key] = {
      status: issue.status,
      ...(row && { statusName: row.name, statusColor: row.color }),
      title: issue.title,
      href: routes.issue(workspace.slug, issueKey(project.prefix, issue)),
    };
  }
  return refs;
}

/** A person of the workspace: the directory entry, the membership and whether they left. */
export type Person = { user: SyncRow<'user'>; membership: SyncRow<'workspace_member'>; former: boolean };

/** What to show for someone without a name. */
export function personLabel(user: Pick<SyncRow<'user'>, 'name' | 'email'>): string {
  return user.name?.trim() || user.email;
}

function comparePeople(a: SyncRow<'user'>, b: SyncRow<'user'>): number {
  return personLabel(a).localeCompare(personLabel(b)) || (a.id < b.id ? -1 : 1);
}

function personOf(query: Query, userId: string): Person | null {
  const user = query.row('user', userId);
  const membershipId = query.lookup('workspaceMemberByUser', userId);
  const membership = membershipId ? query.row('workspace_member', membershipId) : undefined;
  return user && membership ? { user, membership, former: membership.removed_at !== null } : null;
}

/** The workspace's current members by name: the members page. Former members only with `former`, after the others. */
export function selectWorkspaceMembers(
  query: Query,
  workspaceId: string,
  options: { former?: boolean } = {},
): Person[] {
  const people: Person[] = [];
  for (const id of query.ids('currentMembersByWorkspace', workspaceId)) {
    const membership = query.row('workspace_member', id);
    const person = membership && personOf(query, membership.user_id);
    if (person) people.push(person);
  }
  people.sort((a, b) => comparePeople(a.user, b.user));
  if (!options.former) return people;
  const former = query
    .rows('workspace_member')
    .filter((membership) => membership.workspace_id === workspaceId && membership.removed_at !== null)
    .flatMap((membership) => personOf(query, membership.user_id) ?? [])
    .sort((a, b) => comparePeople(a.user, b.user));
  return [...people, ...former];
}

/** A team's members who are current in the workspace, by name. */
export function selectTeamMembers(query: Query, teamId: string): SyncRow<'user'>[] {
  const users: SyncRow<'user'>[] = [];
  for (const id of query.ids('teamMembersByTeam', teamId)) {
    const member = query.row('team_member', id);
    const person = member && personOf(query, member.user_id);
    if (person && !person.former) users.push(person.user);
  }
  return users.sort(comparePeople);
}

/**
 * The people who can see a project, by name: the assignee picker. The permission rule on the local copy
 * (data-model.md, visible_project): current owners; a public project's team, and in a public team everyone but guests; a
 * private project's members who are also in the team. Only current members of the workspace count. Empty for a project
 * the person can't see.
 */
export function selectProjectViewers(query: Query, projectId: string): SyncRow<'user'>[] {
  const project = query.row('project', projectId);
  if (!project) return [];
  const viewers = new Map<string, SyncRow<'user'>>();
  const add = (userId: string) => {
    const person = viewers.has(userId) ? null : personOf(query, userId);
    if (person && !person.former) viewers.set(userId, person.user);
  };
  for (const id of query.ids('currentOwnersByWorkspace', project.workspace_id)) {
    const owner = query.row('workspace_member', id);
    if (owner) add(owner.user_id);
  }
  const inTeam = new Set<string>();
  for (const id of query.ids('teamMembersByTeam', project.team_id)) {
    const member = query.row('team_member', id);
    if (member) inTeam.add(member.user_id);
  }
  if (project.access === 'public') {
    for (const userId of inTeam) add(userId);
    if (query.row('team', project.team_id)?.access === 'public') {
      for (const id of query.ids('currentMembersByWorkspace', project.workspace_id)) {
        const member = query.row('workspace_member', id);
        if (member && member.role !== 'guest') add(member.user_id);
      }
    }
  } else {
    for (const id of query.ids('projectMembersByProject', projectId)) {
      const member = query.row('project_member', id);
      if (member && inTeam.has(member.user_id)) add(member.user_id);
    }
  }
  return [...viewers.values()].sort(comparePeople);
}

/**
 * The people listed as members of a private project, by name: the settings page's list. Not the owners who see it
 * without a membership (D20): that is `selectProjectViewers`. Only current members of the workspace count; a project
 * that is public has no list (D20) and so none here.
 */
export function selectProjectMembers(query: Query, projectId: string): SyncRow<'user'>[] {
  const users: SyncRow<'user'>[] = [];
  for (const id of query.ids('projectMembersByProject', projectId)) {
    const member = query.row('project_member', id);
    const person = member && personOf(query, member.user_id);
    if (person && !person.former) users.push(person.user);
  }
  return users.sort(comparePeople);
}

/**
 * How many issues of a project are assigned to a person: what removing them from a private project would unassign
 * (D9), counted in the local copy, which holds every issue of a project an owner sees. A function read at call time.
 */
export function countAssignedIssues(query: Query, projectId: string, userId: string): number {
  let count = 0;
  for (const status of WORKFLOW_STATUS_ORDER) {
    for (const index of ['issuesByProjectStatus', 'archivedByProjectStatus'] as const) {
      for (const id of query.ids(index, `${projectId}:${status}`)) {
        if (query.peek('issue', id)?.assignee_id === userId) count += 1;
      }
    }
  }
  return count;
}

/** A team's projects by name; archived ones only when asked. The local copy holds only projects the person sees. */
export function selectProjectsOf(
  query: Query,
  teamId: string,
  options: { archived?: boolean } = {},
): SyncRow<'project'>[] {
  const projects: SyncRow<'project'>[] = [];
  for (const id of query.ids('projectsByTeam', teamId)) {
    const project = query.row('project', id);
    if (project && (options.archived || project.archived_at === null)) projects.push(project);
  }
  return projects;
}

/** A person's role in the workspace; `null` when they aren't a current member (never synced, or removed). */
export function selectWorkspaceRole(query: Query, userId: string): SyncRow<'workspace_member'>['role'] | null {
  const id = query.lookup('workspaceMemberByUser', userId);
  const membership = id ? query.row('workspace_member', id) : undefined;
  return membership && membership.removed_at === null ? membership.role : null;
}

/**
 * Every team a person can see, by name (the server's `visible_team`): all of them for an owner, the ones they are in,
 * and, for anyone but a guest, the public ones.
 */
export function selectVisibleTeams(query: Query, userId: string): SyncRow<'team'>[] {
  const role = selectWorkspaceRole(query, userId);
  if (role === null) return [];
  if (role === 'owner') return selectTeams(query);
  const own = new Set(selectTeamsOf(query, userId).map((team) => team.id));
  return selectTeams(query).filter((team) => own.has(team.id) || (role !== 'guest' && team.access === 'public'));
}

/**
 * The teams the sidebar lists, by name: every team for an owner, the teams they are in for a member, none for someone
 * who isn't a current member. Teams hold no secrets: a team stays listed even when none of its projects is visible
 * (F9).
 */
export function selectSidebarTeams(query: Query, userId: string): SyncRow<'team'>[] {
  const role = selectWorkspaceRole(query, userId);
  if (role === null) return [];
  return role === 'owner' ? selectTeams(query) : selectTeamsOf(query, userId);
}

/**
 * Whether a person can see a project: the permission rule (data-model.md, `visible_project`) on the local copy. The
 * server already sends only visible projects; the sidebar checks again, so a stale or over-sent row never shows a
 * private project to someone who isn't in it. `role` is `selectWorkspaceRole` of the same person, passed in so a loop
 * over many projects reads it once.
 */
export function canSeeProject(query: Query, project: SyncRow<'project'>, userId: string, role: string | null): boolean {
  if (role === 'owner') return true;
  if (role === null) return false;
  const inTeam = query
    .ids('teamMembersByUser', userId)
    .some((id) => query.row('team_member', id)?.team_id === project.team_id);
  // A public project of a public team is for everyone in the workspace but a guest.
  if (!inTeam) {
    return role !== 'guest' && project.access === 'public' && query.row('team', project.team_id)?.access === 'public';
  }
  if (project.access === 'public') return true;
  return query
    .ids('projectMembersByProject', project.id)
    .some((id) => query.row('project_member', id)?.user_id === userId);
}

/**
 * A team's projects in the sidebar: the ones the person can see and that aren't archived, the team's default
 * (Triage) project first, then by name. Archived projects have no place in the sidebar (F20).
 */
export function selectSidebarProjects(query: Query, teamId: string, userId: string): SyncRow<'project'>[] {
  const role = selectWorkspaceRole(query, userId);
  const team = query.row('team', teamId);
  const projects = selectProjectsOf(query, teamId).filter((project) => canSeeProject(query, project, userId, role));
  const first = team?.default_project_id;
  return first ? [...projects.filter((p) => p.id === first), ...projects.filter((p) => p.id !== first)] : projects;
}

/**
 * The project a page address names (`/{workspace}/project/ACM`), when the person can see it: a private project
 * they aren't in is `undefined`, the same as one that isn't in the local copy, so the page can't tell them apart
 * (D3). Archived projects are found too: their address keeps working.
 */
export function selectProjectByPrefix(query: Query, prefix: string, userId: string): SyncRow<'project'> | undefined {
  const projectId = query.lookup('projectByPrefix', prefix.toUpperCase());
  const project = projectId ? query.row('project', projectId) : undefined;
  if (!project) return undefined;
  return canSeeProject(query, project, userId, selectWorkspaceRole(query, userId)) ? project : undefined;
}

/** A project's milestones, the earliest target date first and those without one last. */
export function selectMilestonesOf(query: Query, projectId: string): SyncRow<'milestone'>[] {
  return query.ids('milestonesByProject', projectId).flatMap((id) => query.row('milestone', id) ?? []);
}

/** A milestone's progress, counted like a project's: its issues in Done and its issues except the Canceled ones. */
export function selectMilestoneProgress(query: Query, milestoneId: string): { done: number; total: number } {
  const count = (status: IssueStatus) => query.ids('issuesByMilestoneStatus', `${milestoneId}:${status}`).length;
  let total = 0;
  for (const status of LIST_STATUS_ORDER) if (countsInProgress(status)) total += count(status);
  return { done: count('done'), total };
}

/** A project's updates, newest first. */
export function selectProjectUpdates(query: Query, projectId: string): SyncRow<'project_update'>[] {
  return query.ids('updatesByProject', projectId).flatMap((id) => query.row('project_update', id) ?? []);
}

/** A project's health: that of its newest update, or `null` while it has none. */
export function selectProjectHealth(query: Query, projectId: string): SyncRow<'project_update'>['health'] | null {
  const [newest] = query.ids('updatesByProject', projectId);
  return (newest ? query.row('project_update', newest)?.health : undefined) ?? null;
}

/** The name of a new team's first project (`team.create`). */
const TRIAGE_NAME = 'Triage';

/** One row of the projects page. */
export type ProjectListRow = {
  project: SyncRow<'project'>;
  teamName: string;
  leadName: string | null;
  health: SyncRow<'project_update'>['health'] | null;
  /**
   * The "Triage" a team is made with, where its new issues land: a place, not work with a plan. One that has been given
   * another name is a project like the others.
   */
  isTriage: boolean;
  done: number;
  total: number;
};

/** Every project the person can see, archived ones too: the page filters and sorts them. */
export function selectProjectList(query: Query, userId: string): ProjectListRow[] {
  const role = selectWorkspaceRole(query, userId);
  return query
    .rows('project')
    .filter((project) => canSeeProject(query, project, userId, role))
    .map((project) => {
      const lead = project.lead_id ? query.row('user', project.lead_id) : undefined;
      const team = query.row('team', project.team_id);
      return {
        project,
        teamName: team?.name ?? '',
        isTriage: team?.default_project_id === project.id && project.name === TRIAGE_NAME,
        leadName: lead ? personLabel(lead) : null,
        health: selectProjectHealth(query, project.id),
        ...selectProjectProgress(query, project.id),
      };
    });
}

/**
 * A project's progress, done out of total (F20, #205): `done` is the issues in Done, `total` every issue except the
 * Canceled ones. Canceled means "won't be done" and replaces deleting an issue (glossary), so a canceled issue is
 * neither work done nor work left: it leaves both numbers, as a deleted one would. A project whose issues are all
 * Canceled has `total` 0, and shows no progress. Sub-issues are issues of the project and count like the rest.
 */
export function selectProjectProgress(query: Query, projectId: string): { done: number; total: number } {
  const count = (status: IssueStatus) =>
    query.ids('issuesByProjectStatus', `${projectId}:${status}`).length +
    query.ids('archivedByProjectStatus', `${projectId}:${status}`).length;
  let total = 0;
  for (const status of LIST_STATUS_ORDER) if (countsInProgress(status)) total += count(status);
  return { done: count('done'), total };
}

/**
 * The estimates of some issues added up (#775): of the Done ones, and of all but the Canceled ones. `null` where the
 * team estimates nothing or none of the issues has an estimate, so there is no total to show.
 */
function sumEstimates(
  query: Query,
  teamId: string | undefined,
  idsOf: (status: IssueStatus) => readonly string[],
): { done: number; total: number } | null {
  const scale = teamId ? query.row('team', teamId)?.estimate_scale : undefined;
  if (!scale || scale === 'none') return null;
  let done = 0;
  let total = 0;
  for (const status of LIST_STATUS_ORDER) {
    if (status === 'canceled') continue;
    for (const id of idsOf(status)) {
      const estimate = query.row('issue', id)?.estimate ?? 0;
      total += estimate;
      if (status === 'done') done += estimate;
    }
  }
  return total > 0 ? { done, total } : null;
}

/** A project's points, over the issues its progress counts. */
export function selectProjectPoints(query: Query, projectId: string): { done: number; total: number } | null {
  return sumEstimates(query, query.row('project', projectId)?.team_id, (status) => [
    ...query.ids('issuesByProjectStatus', `${projectId}:${status}`),
    ...query.ids('archivedByProjectStatus', `${projectId}:${status}`),
  ]);
}

/** A cycle's points, over the issues its progress counts (those `viewerId` can see, P2). */
export function selectCyclePoints(
  query: Query,
  cycleId: string,
  viewerId?: string,
): { done: number; total: number } | null {
  const visible = cycleVisibility(query, viewerId);
  return sumEstimates(query, query.row('cycle', cycleId)?.team_id, (status) =>
    visible([
      ...query.ids('issuesByCycleStatus', `${cycleId}:${status}`),
      ...query.ids('archivedByCycleStatus', `${cycleId}:${status}`),
    ]),
  );
}

/** How many issues a project holds, in every status: the list is empty or not (F9). */
export function selectProjectIssueCount(query: Query, projectId: string): number {
  return TEAM_STATUS_ORDER.reduce(
    (sum, status) => sum + query.ids('issuesByProjectStatus', `${projectId}:${status}`).length,
    0,
  );
}

/**
 * How many issues a list scope holds, in every status: whether My issues, a team's list or a project's is empty (F9,
 * F10). Counts index entries only; for a team it doesn't merge and sort the groups the way the list does.
 */
export function selectScopeIssueCount(query: Query, scope: IssueScope): number {
  if ('tab' in scope) {
    return personGroups(query, scope, LIST_STATUS_ORDER).reduce((sum, group) => sum + group.issueIds.length, 0);
  }
  if ('projectId' in scope) return selectProjectIssueCount(query, scope.projectId);
  const order = listOrderOf(scope);
  const keys = (prefix: string) => order.map((status) => `${prefix}:${status}`);
  if ('assigneeId' in scope) {
    return keys(scope.assigneeId).reduce((sum, key) => sum + query.ids('issuesByAssigneeStatus', key).length, 0);
  }
  if ('cycleId' in scope) {
    const visible = cycleVisibility(query, scope.viewerId);
    return keys(scope.cycleId).reduce((sum, key) => sum + visible(query.ids('issuesByCycleStatus', key)).length, 0);
  }
  return teamProjectIds(query, scope).reduce(
    (sum, projectId) => sum + keys(projectId).reduce((n, key) => n + query.ids('issuesByProjectStatus', key).length, 0),
    0,
  );
}

/**
 * The team a page address names, when the person may open its list: a team they can see. One they can't is
 * `undefined`, the same as one that isn't in the copy (D3).
 */
export function selectTeamOfPerson(query: Query, teamId: string, userId: string): SyncRow<'team'> | undefined {
  return selectVisibleTeams(query, userId).find((team) => team.id === teamId);
}

/** The archived issues of every project in the copy, the last archived first (#697). */
export function selectArchivedIssueIds(query: Query): string[] {
  const rows: SyncRow<'issue'>[] = [];
  for (const { id: projectId } of query.rows('project')) {
    for (const status of LIST_STATUS_ORDER) {
      for (const id of query.ids('archivedByProjectStatus', `${projectId}:${status}`)) {
        const issue = query.row('issue', id);
        if (issue) rows.push(issue);
      }
    }
  }
  rows.sort((a, b) => (b.archived_at ?? '').localeCompare(a.archived_at ?? '') || b.id.localeCompare(a.id));
  return rows.map((row) => row.id);
}

/**
 * The issues in triage of a team's projects that `viewerId` can see, snoozed ones too, the nearest SLA deadline first and
 * then the longest waiting (#708). Which are snoozed depends on the time: the reader decides.
 */
export function selectTriageIssues(query: Query, teamId: string, viewerId?: string): SyncRow<'issue'>[] {
  const issues: SyncRow<'issue'>[] = [];
  for (const projectId of teamProjectIds(query, { teamId, viewerId })) {
    for (const id of query.ids('issuesByProjectStatus', `${projectId}:triage`)) {
      const issue = query.row('issue', id);
      if (issue) issues.push(issue);
    }
  }
  return issues.sort(compareTriage);
}

/**
 * Whether an issue `userId` creates in the project without naming a status goes to triage, as the server decides it
 * (#708): the team's queue is on and the person is not in the team.
 */
export function selectStartsInTriage(query: Query, projectId: string, userId: string): boolean {
  const teamId = query.row('project', projectId)?.team_id;
  if (!teamId || !query.row('team', teamId)?.triage_enabled) return false;
  return !query.ids('teamMembersByTeam', teamId).some((id) => query.row('team_member', id)?.user_id === userId);
}

/** New assignments not seen yet: the count next to My issues. */
export function selectNewAssignmentCount(query: Query, userId: string): number {
  return selectNewAssignmentIssueIds(query, userId).length;
}

/** The issues a person has a new assignment on (an unseen marker), for the dots of a list: one read for all its rows. */
export function selectNewAssignmentIssueIds(query: Query, userId: string): string[] {
  const issueIds: string[] = [];
  for (const id of query.ids('unseenMarkersByUser', userId)) {
    const marker = query.row('assignment_marker', id);
    // An archived issue is not in My issues, so it is not counted as new there.
    if (marker && !query.row('issue', marker.issue_id)?.archived_at) issueIds.push(marker.issue_id);
  }
  return issueIds.sort();
}

/** How many sub-issues an issue has and how many of them are Done: the "1/3" of the sub-issues block (components.md). */
export function selectSubIssueProgress(query: Query, parentId: string): { done: number; total: number } {
  const ids = query.ids('issuesByParent', parentId);
  let done = 0;
  for (const id of ids) if (query.row('issue', id)?.status === 'done') done += 1;
  return { done, total: ids.length };
}

/** A team's cycles, the earliest first (the picker lists them, the cycle pages tell current from upcoming). */
export function selectCyclesOf(query: Query, teamId: string): SyncRow<'cycle'>[] {
  const cycles: SyncRow<'cycle'>[] = [];
  for (const id of query.ids('cyclesByTeam', teamId)) {
    const cycle = query.row('cycle', id);
    if (cycle) cycles.push(cycle);
  }
  return cycles;
}

/** The cycle an issue is in, when the local copy holds it (always, for a cycle of a team the person can see). */
export function selectIssueCycle(query: Query, issueId: string): SyncRow<'cycle'> | undefined {
  const cycleId = query.row('issue', issueId)?.cycle_id;
  return cycleId ? query.row('cycle', cycleId) : undefined;
}

/** A team's cycle by its number (the address of a cycle page), or `undefined` when the copy has none. */
export function selectCycleByNumber(query: Query, teamId: string, number: number): SyncRow<'cycle'> | undefined {
  return selectCyclesOf(query, teamId).find((cycle) => cycle.number === number);
}

/**
 * A cycle's progress: its issues in Done and its issues except the Canceled ones, the rule of a project's progress
 * (`selectProjectProgress`). With `viewerId` only the issues of projects that person can see count (P2): a private
 * project they are not in adds nothing to either number. Reads index entries, and each issue's project only for that.
 */
export function selectCycleProgress(query: Query, cycleId: string, viewerId?: string): { done: number; total: number } {
  const visible = cycleVisibility(query, viewerId);
  const count = (status: IssueStatus) =>
    visible(query.ids('issuesByCycleStatus', `${cycleId}:${status}`)).length +
    visible(query.ids('archivedByCycleStatus', `${cycleId}:${status}`)).length;
  const done = count('done');
  const total = LIST_STATUS_ORDER.reduce((sum, status) => (countsInProgress(status) ? sum + count(status) : sum), 0);
  return { done, total };
}

/**
 * The issues that are, or ever were, in a cycle, each with its Activity: what `cycleDays` counts. Only those of projects
 * `viewerId` can see (P2). Archived ones count, as in the progress; a deleted one is not in the local copy.
 */
export function selectCycleHistory(
  query: Query,
  cycleId: string,
  viewerId?: string,
): (HistoryIssue & { issue: SyncRow<'issue'> })[] {
  const ids = new Set<string>();
  for (const status of LIST_STATUS_ORDER) {
    for (const index of ['issuesByCycleStatus', 'archivedByCycleStatus'] as const) {
      for (const id of query.ids(index, `${cycleId}:${status}`)) ids.add(id);
    }
  }
  for (const index of ['activityByCycleTo', 'activityByCycleFrom'] as const) {
    for (const eventId of query.ids(index, cycleId)) {
      const event = query.row('activity_event', eventId);
      // An entry may arrive before its issue is in the view.
      if (event && query.row('issue', event.issue_id)) ids.add(event.issue_id);
    }
  }
  return cycleVisibility(
    query,
    viewerId,
  )([...ids]).map((id) => ({
    issue: query.row('issue', id) as SyncRow<'issue'>,
    confirmed: query.confirmedRow('issue', id),
    activity: query.ids('activityByIssue', id).flatMap((eventId) => query.row('activity_event', eventId) ?? []),
  }));
}

/** A cycle's days up to `today` (`cycleDays`); none for a cycle that isn't there or hasn't started. */
export function selectCycleDays(
  query: Query,
  cycleId: string,
  viewerId: string | undefined,
  today: string,
): CycleDay[] {
  const cycle = query.row('cycle', cycleId);
  return cycle ? cycleDays(cycle, selectCycleHistory(query, cycleId, viewerId), today) : [];
}

/** An issue that could be put in a cycle. */
export type CycleCandidate = {
  issue: SyncRow<'issue'>;
  project: SyncRow<'project'>;
  /** The cycle it is in now: adding it takes it out of that one. */
  cycle: SyncRow<'cycle'> | undefined;
};

/** Nearest to being done first: what is being worked on is what most likely belongs in a cycle. */
const CANDIDATE_STATUSES = ['in_progress', 'in_review', 'todo', 'backlog'] as const satisfies readonly IssueStatus[];

/**
 * The open issues of a cycle's team that are not in the cycle, in the projects `viewerId` can see: what "Add issues" of
 * a cycle page offers. Issues in no cycle come first, then by priority and status. Archived issues and projects are
 * read-only, so they are left out.
 */
export function selectCycleCandidates(query: Query, cycleId: string, viewerId?: string): CycleCandidate[] {
  const cycle = query.row('cycle', cycleId);
  if (!cycle) return [];
  const found: CycleCandidate[] = [];
  for (const projectId of teamProjectIds(query, { teamId: cycle.team_id, viewerId })) {
    const project = query.row('project', projectId);
    if (!project || project.archived_at !== null) continue;
    for (const status of CANDIDATE_STATUSES) {
      for (const id of query.ids('issuesByProjectStatus', `${projectId}:${status}`)) {
        const issue = query.row('issue', id);
        if (!issue || issue.cycle_id === cycleId) continue;
        const current = issue.cycle_id === null ? undefined : query.row('cycle', issue.cycle_id);
        found.push({ issue, project, cycle: current });
      }
    }
  }
  const status = (candidate: CycleCandidate) => CANDIDATE_STATUSES.indexOf(candidate.issue.status as 'todo');
  return found.sort(
    (a, b) =>
      Number(a.issue.cycle_id !== null) - Number(b.issue.cycle_id !== null) ||
      issuePrioritySchema.options.indexOf(a.issue.priority) - issuePrioritySchema.options.indexOf(b.issue.priority) ||
      status(a) - status(b) ||
      compareIssues(a.issue, b.issue),
  );
}

/** One row of a cycle's breakdown: what people read for it, and its counts. */
export type CycleShare = CycleSlice & { name: string };

export type CycleShares = CycleCounts & {
  assignees: CycleShare[];
  labels: CycleShare[];
  /** Keys are priorities, highest first; the screen names them. */
  priorities: CycleSlice[];
  projects: CycleShare[];
};

/**
 * What a cycle holds, split by assignee, label, priority and project, over the issues `viewerId` can see (P2). A
 * finished cycle reads as it stood at the end of its last day, so what rolled over is still counted as not done; who
 * has an issue and its labels are as they are now.
 */
export function selectCycleShares(
  query: Query,
  cycleId: string,
  viewerId: string | undefined,
  today: string,
): CycleShares | null {
  const cycle = query.row('cycle', cycleId);
  if (!cycle) return null;
  const standing = cycleStanding(cycle, selectCycleHistory(query, cycleId, viewerId), today);
  const breakdown = cycleBreakdown(
    standing.map(({ item: { issue }, status }) => ({
      status,
      assigneeId: issue.assignee_id,
      priority: issue.priority,
      projectId: issue.project_id,
      labelIds: selectIssueLabels(query, issue.id).map((label) => label.id),
    })),
  );
  return {
    ...cycleCounts(standing.map(({ status }) => status)),
    assignees: namedSlices(breakdown.assignees, (id) => {
      const user = id === null ? undefined : query.row('user', id);
      return id === null ? 'Unassigned' : user ? personLabel(user) : 'Unknown';
    }),
    labels: namedSlices(breakdown.labels, (id) =>
      id === null ? 'No label' : (query.row('label', id)?.name ?? 'Unknown'),
    ),
    priorities: breakdown.priorities,
    projects: namedSlices(breakdown.projects, (id) => query.row('project', id ?? '')?.name ?? 'Unknown'),
  };
}

/**
 * A team's velocity over its latest finished cycles: what each had done by the end of its last day (`velocityOf`).
 * `null` also while Activity is still being read: without it the past reads as the present.
 */
export function selectTeamVelocity(
  query: Query,
  teamId: string,
  viewerId: string | undefined,
  today: string,
): Velocity | null {
  const latest = selectCompletedCycles(query, teamId, viewerId, today, VELOCITY_CYCLES);
  return velocityOf(latest.map(({ completed }) => completed).reverse());
}

/** What each of a team's latest `limit` finished cycles completed, oldest first; none while Activity is being read. */
export function selectCompletedCycles(
  query: Query,
  teamId: string,
  viewerId: string | undefined,
  today: string,
  limit: number,
): { cycle: SyncRow<'cycle'>; completed: number }[] {
  if (query.partial()) return [];
  return selectCyclesOf(query, teamId)
    .filter((cycle) => cycle.ends_on < today)
    .slice(-limit)
    .map((cycle) => ({ cycle, completed: selectCycleDays(query, cycle.id, viewerId, today).at(-1)?.completed ?? 0 }));
}

/** Whether an issue carries the "new" marker for a person: the dot on its row in My issues. */
export function selectHasNewAssignment(query: Query, issueId: string, userId: string): boolean {
  return query.ids('markersByIssue', issueId).some((id) => {
    const marker = query.row('assignment_marker', id);
    return marker?.user_id === userId && marker.assignment_seen_at === null;
  });
}

/** One relation of an issue, read from its side: how this issue reads it, and the issue on the other end. */
export type IssueRelationEntry = {
  relation: SyncRow<'issue_relation'>;
  side: IssueRelationSide;
  /** The issue on the other end, with its project: one the person can see. */
  issue: SyncRow<'issue'>;
  project: SyncRow<'project'>;
};

/** Whether an issue is still open: not Done, Canceled or Duplicate (which stop it blocking, P15). */
export const isOpenStatus = (status: IssueStatus): boolean => !isClosedStatus(status);

/**
 * The relations of an issue that the person may read (P15: a relation shows only to people who can see both issues).
 * The server sends only such rows, but the local copy can still hold an issue the person has lost sight of until the
 * next pull, so each other end is checked here too: it must be in the copy and in a project the person can see.
 * Oldest first, then by ID.
 */
export function selectIssueRelations(query: Query, issueId: string, userId: string): IssueRelationEntry[] {
  const found: IssueRelationEntry[] = [];
  const role = selectWorkspaceRole(query, userId);
  const projects = new Map<string, SyncRow<'project'> | null>();
  const seen = new Set<string>();
  for (const index of ['relationsByIssue', 'relationsByRelated'] as const) {
    for (const id of query.ids(index, issueId)) {
      if (seen.has(id)) continue;
      seen.add(id);
      const relation = query.row('issue_relation', id);
      if (!relation) continue;
      const side = issueRelationSide(relation, issueId);
      const otherId = otherIssueOfRelation(relation, issueId);
      if (side === null || otherId === null || otherId === issueId) continue;
      const issue = query.row('issue', otherId);
      if (!issue) continue;
      if (!projects.has(issue.project_id)) {
        const project = query.row('project', issue.project_id);
        projects.set(issue.project_id, project && canSeeProject(query, project, userId, role) ? project : null);
      }
      const project = projects.get(issue.project_id);
      if (project) found.push({ relation, side, issue, project });
    }
  }
  return found.sort(
    (a, b) => a.relation.created_at.localeCompare(b.relation.created_at) || a.relation.id.localeCompare(b.relation.id),
  );
}

/** Whether an issue has an open blocker the person can see: the "blocked" icon on the list and the board. */
export function selectIsBlocked(query: Query, issueId: string, userId: string): boolean {
  const ids = query.ids('relationsByRelated', issueId);
  if (ids.length === 0) return false;
  let role: SyncRow<'workspace_member'>['role'] | null | undefined;
  for (const id of ids) {
    const relation = query.row('issue_relation', id);
    if (relation?.type !== 'blocks') continue;
    const blocker = query.row('issue', relation.issue_id);
    if (!blocker || !isOpenStatus(blocker.status)) continue;
    const project = query.row('project', blocker.project_id);
    if (!project) continue;
    if (role === undefined) role = selectWorkspaceRole(query, userId);
    if (canSeeProject(query, project, userId, role)) return true;
  }
  return false;
}

/** An issue's labels, by name. */
export function selectIssueLabels(query: Query, issueId: string): SyncRow<'label'>[] {
  const labels: SyncRow<'label'>[] = [];
  for (const id of query.ids('labelsByIssue', issueId)) {
    const link = query.row('issue_label', id);
    const label = link && query.row('label', link.label_id);
    if (label) labels.push(label);
  }
  return labels.sort(byName);
}

/** Every label of the workspace by name: the label picker's list (D14, one list for all teams). */
export function selectLabels(query: Query): SyncRow<'label'>[] {
  return [...query.rows('label')].sort(byName);
}

/**
 * The label that has this name, ignoring case and surrounding spaces, as the server compares them. The picker uses it
 * to offer the existing label instead of "create", so a duplicate name rarely reaches `label_name_taken`.
 */
export function selectLabelByName(query: Query, name: string): SyncRow<'label'> | undefined {
  const wanted = name.trim().toLowerCase();
  return query.rows('label').find((label) => label.name.toLowerCase() === wanted);
}

/** A team and the projects of it an issue can be moved to. */
export type MoveTargets = { team: SyncRow<'team'>; projects: SyncRow<'project'>[] };

/**
 * Where a person can move an issue (F14, D23): every project they can see, across teams, except the issue's current
 * one, grouped by team. Archived projects have no place in it, and a team with no such project is left out.
 */
export function selectMoveTargets(query: Query, userId: string, currentProjectId: string): MoveTargets[] {
  const targets: MoveTargets[] = [];
  for (const team of selectVisibleTeams(query, userId)) {
    const projects = selectSidebarProjects(query, team.id, userId).filter((project) => project.id !== currentProjectId);
    if (projects.length > 0) targets.push({ team, projects });
  }
  return targets;
}
