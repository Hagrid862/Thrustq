'use client';

/**
 * React access to the store: a provider and selector hooks on `useSyncExternalStore`. Each hook re-renders its
 * component only when the topics its selector read changed and the result differs.
 */
import type { CycleDay, IssueStatus, SyncEntity, SyncRow } from '@thrustq/shared';
import { createContext, type ReactNode, useCallback, useContext, useMemo, useSyncExternalStore } from 'react';
import { useFilterClockKey } from '../filters/clock';
import { filtersKey, type IssueFilters } from '../filters/model';
import { type IssueRefs, issueKeysIn } from '../markdown/issue-refs';
import {
  type CommentAuthor,
  type CycleCandidate,
  type CycleShares,
  countAssignedIssues,
  type IssueByKey,
  type IssueGroup,
  type IssueRelationEntry,
  type IssueScope,
  type MoveTargets,
  type Person,
  type ProjectListRow,
  Query,
  type ReactionGroup,
  Selection,
  selectArchivedIssueIds,
  selectCommentAuthor,
  selectCycleByNumber,
  selectCycleCandidates,
  selectCycleDays,
  selectCyclePoints,
  selectCycleProgress,
  selectCycleShares,
  selectCyclesOf,
  selectHasNewAssignment,
  selectIsBlocked,
  selectIssueByKey,
  selectIssueCycle,
  selectIssueGroups,
  selectIssueLabels,
  selectIssueRefs,
  selectIssueRelations,
  selectLabels,
  selectMentionNames,
  selectMilestoneProgress,
  selectMilestonesOf,
  selectMoveTargets,
  selectNewAssignmentCount,
  selectNewAssignmentIssueIds,
  selectOwnDashboards,
  selectPrefixHolder,
  selectProjectByPrefix,
  selectProjectHealth,
  selectProjectIssueCount,
  selectProjectList,
  selectProjectMembers,
  selectProjectPoints,
  selectProjectProgress,
  selectProjectsOf,
  selectProjectUpdates,
  selectProjectViewers,
  selectReactionGroups,
  selectSavedViews,
  selectScopeIssueCount,
  selectScopeMatchCount,
  selectSidebarProjects,
  selectSidebarTeams,
  selectSubIssueProgress,
  selectTeamDashboards,
  selectTeamMembers,
  selectTeamOfPerson,
  selectTeams,
  selectTeamsOf,
  selectTeamVelocity,
  selectTeamViews,
  selectUpdateReactionGroups,
  selectUser,
  selectWorkspace,
  selectWorkspaceMembers,
  selectWorkspaceRole,
  type TeamDashboard,
  type TeamView,
} from './query';
import type { Store, StoreStatus } from './store';

const StoreContext = createContext<Store | null>(null);

export function StoreProvider({ store, children }: { store: Store; children: ReactNode }) {
  return <StoreContext.Provider value={store}>{children}</StoreContext.Provider>;
}

/** The store of the signed-in person's workspace. */
export function useStore(): Store {
  const store = useContext(StoreContext);
  if (!store) throw new Error('useStore needs a StoreProvider');
  return store;
}

/** Subscribes to a `Selection`. Make it with `useMemo`, so it lives as long as its inputs. */
export function useSelection<T>(selection: Selection<T>): T {
  return useSyncExternalStore(selection.subscribe, selection.getSnapshot, selection.getSnapshot);
}

/**
 * Any selector. `select` must be a pure function of the query and `key`; a new `key` makes a new selection. For the
 * cases the named hooks below don't cover.
 */
export function useQuery<T>(key: string, select: (query: Query) => T): T {
  const store = useStore();
  // `select` is a function of `key`, so the selection depends on the key only.
  // biome-ignore lint/correctness/useExhaustiveDependencies: see above
  const selection = useMemo(() => new Selection(store, select), [store, key]);
  return useSelection(selection);
}

export function useStoreStatus(): StoreStatus {
  return useQuery('status', (query) => query.status());
}

/** Whether comments, Activity and old IDs are still being read from the local database (`Store.partial`). */
export function useStorePartial(): boolean {
  return useQuery('partial', (query) => query.partial());
}

/** A visible row by ID: one map lookup. */
export function useRow<E extends SyncEntity>(entity: E, id: string | null | undefined): SyncRow<E> | undefined {
  return useQuery(`row:${entity}:${id}`, (query) => (id ? query.row(entity, id) : undefined));
}

export function useIssue(id: string | null | undefined): SyncRow<'issue'> | undefined {
  return useRow('issue', id);
}

/** An issue by a key such as `WEB-42`, current or old: two map lookups. */
export function useIssueByKey(key: string): IssueByKey | null {
  return useQuery(`key:${key}`, (query) => selectIssueByKey(query, key));
}

/**
 * List groups (default) or board columns (`WORKFLOW_STATUS_ORDER`) of a project, a team or an assignee, narrowed by
 * `filters` when they are set (#198). A new filter set is a new selection; the same filters read the same one.
 */
export function useIssueGroups(
  scope: IssueScope,
  order?: readonly IssueStatus[],
  filters?: IssueFilters,
): IssueGroup[] {
  const clock = useFilterClockKey(filters);
  const key = `groups:${JSON.stringify(scope)}:${order?.join(',') ?? 'default'}:${filters ? filtersKey(filters) : ''}:${clock}`;
  return useQuery(key, (query) => selectIssueGroups(query, scope, order, filters));
}

/** How many issues of a scope pass the filters, in every status: no results when it is zero. */
export function useScopeMatchCount(scope: IssueScope, filters: IssueFilters): number {
  const clock = useFilterClockKey(filters);
  return useQuery(`scope-match:${JSON.stringify(scope)}:${filtersKey(filters)}:${clock}`, (query) =>
    selectScopeMatchCount(query, scope, filters),
  );
}

/** The project the address names, when the person can see it (`undefined` for one they can't, like a missing one). */
export function useProjectByPrefix(prefix: string, userId: string | null | undefined): SyncRow<'project'> | undefined {
  return useQuery(`project-prefix:${prefix}:${userId}`, (query) =>
    userId ? selectProjectByPrefix(query, prefix, userId) : undefined,
  );
}

/** The archived issues of every project the person sees, the last archived first. */
export function useArchivedIssueIds(): string[] {
  return useQuery('archived-issues', selectArchivedIssueIds);
}

/** How many issues a project holds, in every status. */
export function useProjectIssueCount(projectId: string | null | undefined): number {
  return useQuery(`issue-count:${projectId}`, (query) => (projectId ? selectProjectIssueCount(query, projectId) : 0));
}

/** A project's progress: its issues in Done and its issues except the Canceled ones (`selectProjectProgress`). */
export function useProjectProgress(projectId: string | null | undefined): { done: number; total: number } {
  return useQuery(`project-progress:${projectId}`, (query) =>
    projectId ? selectProjectProgress(query, projectId) : { done: 0, total: 0 },
  );
}

export function useMilestonesOf(projectId: string | null | undefined): SyncRow<'milestone'>[] {
  return useQuery(`milestones:${projectId}`, (query) => (projectId ? selectMilestonesOf(query, projectId) : []));
}

/** A milestone's progress: its issues in Done and its issues except the Canceled ones. */
export function useMilestoneProgress(milestoneId: string): { done: number; total: number } {
  return useQuery(`milestone-progress:${milestoneId}`, (query) => selectMilestoneProgress(query, milestoneId));
}

/** A project's updates, newest first. */
export function useProjectUpdates(projectId: string): SyncRow<'project_update'>[] {
  return useQuery(`updates:${projectId}`, (query) => selectProjectUpdates(query, projectId));
}

export function useProjectHealth(projectId: string): SyncRow<'project_update'>['health'] | null {
  return useQuery(`health:${projectId}`, (query) => selectProjectHealth(query, projectId));
}

/** Every project the person can see, for the projects page. */
export function useProjectList(userId: string | null | undefined): ProjectListRow[] {
  return useQuery(`project-list:${userId}`, (query) => (userId ? selectProjectList(query, userId) : []));
}

/** How many issues a list scope (a project, a team or an assignee) holds, in every status. */
export function useScopeIssueCount(scope: IssueScope): number {
  return useQuery(`scope-count:${JSON.stringify(scope)}`, (query) => selectScopeIssueCount(query, scope));
}

/** The team the address names, when the person may open it (`undefined` for one they can't, like a missing one). */
export function useTeamOfPerson(teamId: string, userId: string | null | undefined): SyncRow<'team'> | undefined {
  return useQuery(`team-of:${teamId}:${userId}`, (query) =>
    userId ? selectTeamOfPerson(query, teamId, userId) : undefined,
  );
}

export function useTeamsOf(userId: string): SyncRow<'team'>[] {
  return useQuery(`teams:${userId}`, (query) => selectTeamsOf(query, userId));
}

export function useProjectsOf(teamId: string, options: { archived?: boolean } = {}): SyncRow<'project'>[] {
  const archived = options.archived ?? false;
  return useQuery(`projects:${teamId}:${archived}`, (query) => selectProjectsOf(query, teamId, { archived }));
}

/** A team's cycles, the earliest first. */
export function useCyclesOf(teamId: string | null | undefined): SyncRow<'cycle'>[] {
  return useQuery(`cycles:${teamId}`, (query) => (teamId ? selectCyclesOf(query, teamId) : []));
}

/** The cycle an issue is in, if any. */
export function useIssueCycle(issueId: string | null | undefined): SyncRow<'cycle'> | undefined {
  return useQuery(`issue-cycle:${issueId}`, (query) => (issueId ? selectIssueCycle(query, issueId) : undefined));
}

/** A cycle's progress: its issues in Done and its issues except the Canceled ones. */
export function useCycleProgress(
  cycleId: string | null | undefined,
  viewerId?: string,
): { done: number; total: number } {
  return useQuery(`cycle-progress:${cycleId}:${viewerId}`, (query) =>
    cycleId ? selectCycleProgress(query, cycleId, viewerId) : { done: 0, total: 0 },
  );
}

/** A project's points (`selectProjectPoints`). */
export function useProjectPoints(projectId: string): { done: number; total: number } | null {
  return useQuery(`project-points:${projectId}`, (query) => selectProjectPoints(query, projectId));
}

/** A cycle's points (`selectCyclePoints`). */
export function useCyclePoints(cycleId: string, viewerId?: string): { done: number; total: number } | null {
  return useQuery(`cycle-points:${cycleId}:${viewerId}`, (query) => selectCyclePoints(query, cycleId, viewerId));
}

/** A cycle's burn-up: its days up to `today`, over the issues `viewerId` can see (#705). */
export function useCycleDays(cycleId: string, viewerId: string | undefined, today: string): CycleDay[] {
  return useQuery(`cycle-days:${cycleId}:${viewerId}:${today}`, (query) =>
    selectCycleDays(query, cycleId, viewerId, today),
  );
}

/** A cycle's scope split by assignee, label, priority and project; `null` for no such cycle. */
export function useCycleShares(cycleId: string, viewerId: string | undefined, today: string): CycleShares | null {
  return useQuery(`cycle-shares:${cycleId}:${viewerId}:${today}`, (query) =>
    selectCycleShares(query, cycleId, viewerId, today),
  );
}

/** The open issues of a cycle's team that are not in it, for "Add issues". */
export function useCycleCandidates(cycleId: string, viewerId: string | undefined): CycleCandidate[] {
  return useQuery(`cycle-candidates:${cycleId}:${viewerId}`, (query) =>
    selectCycleCandidates(query, cycleId, viewerId),
  );
}

/** A team's velocity; `null` before a first cycle has finished. */
export function useTeamVelocity(teamId: string | null | undefined, viewerId: string | undefined, today: string) {
  return useQuery(`team-velocity:${teamId}:${viewerId}:${today}`, (query) =>
    selectTeamVelocity(query, teamId ?? '', viewerId, today),
  );
}

/** A team's cycle by the number in the address, if the copy has it. */
export function useCycleByNumber(teamId: string, number: number): SyncRow<'cycle'> | undefined {
  return useQuery(`cycle-number:${teamId}:${number}`, (query) => selectCycleByNumber(query, teamId, number));
}

/** Every team in the local copy by name: the person's own, and all of them for an owner. */
export function useTeams(): SyncRow<'team'>[] {
  return useQuery('teams', selectTeams);
}

export function useWorkspace(workspaceId: string): SyncRow<'workspace'> | undefined {
  return useQuery(`workspace:${workspaceId}`, (query) => selectWorkspace(query, workspaceId));
}

/** A directory entry, also of a former member. */
export function useUser(userId: string | null | undefined): SyncRow<'user'> | undefined {
  return useQuery(`user:${userId}`, (query) => (userId ? selectUser(query, userId) : undefined));
}

const noNames: Readonly<Record<string, string>> = {};
const noUnsubscribe = () => {};
const subscribeToNothing = () => noUnsubscribe;
const getNoNames = () => noNames;
/** Anything with the shape of a user id: whoever a mention link of a text points to is among its matches. */
const idShaped = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/**
 * The current names of the people `markdown` mentions (P9), by user id, for `<Markdown mentions>`. Unlike the other
 * hooks it works without a `StoreProvider` (a preview outside the app, a test): then nobody is known, and every
 * mention shows "Unknown person". It follows the directory: a person who is renamed is renamed in the text.
 */
export function useMentionNames(markdown: string): Readonly<Record<string, string>> {
  const store = useContext(StoreContext);
  // Not `parseMentions`: that is who the server tells, and a link written another way shows the person's name too.
  const ids = useMemo(() => [...new Set(markdown.match(idShaped)?.map((id) => id.toLowerCase()))], [markdown]);
  const key = ids.join(',');
  // biome-ignore lint/correctness/useExhaustiveDependencies: `ids` is a function of `key`
  const selection = useMemo(
    () => (store && ids.length > 0 ? new Selection(store, (query) => selectMentionNames(query, ids)) : null),
    [store, key],
  );
  return useSyncExternalStore(
    selection ? selection.subscribe : subscribeToNothing,
    selection ? selection.getSnapshot : getNoNames,
    selection ? selection.getSnapshot : getNoNames,
  );
}

const noRefs: IssueRefs = {};
const getNoRefs = () => noRefs;

/**
 * The issues `markdown` names by key (#698), for `<Markdown issues>`. It follows the copy: a status or title that changes
 * changes the link. Like `useMentionNames` it works without a `StoreProvider`: then, and without `userId` to say what
 * they can see, no key is a link.
 */
export function useIssueRefs(markdown: string, userId: string | undefined): IssueRefs {
  const store = useContext(StoreContext);
  const keys = useMemo(() => issueKeysIn(markdown), [markdown]);
  const joined = keys.join(',');
  // biome-ignore lint/correctness/useExhaustiveDependencies: `keys` is a function of `joined`
  const selection = useMemo(
    () =>
      store && userId && keys.length > 0 ? new Selection(store, (query) => selectIssueRefs(query, keys, userId)) : null,
    [store, joined, userId],
  );
  return useSyncExternalStore(
    selection ? selection.subscribe : subscribeToNothing,
    selection ? selection.getSnapshot : getNoRefs,
    selection ? selection.getSnapshot : getNoRefs,
  );
}

export function useWorkspaceMembers(workspaceId: string, options: { former?: boolean } = {}): Person[] {
  const former = options.former ?? false;
  return useQuery(`members:${workspaceId}:${former}`, (query) =>
    selectWorkspaceMembers(query, workspaceId, { former }),
  );
}

export function useTeamMembers(teamId: string): SyncRow<'user'>[] {
  return useQuery(`team-members:${teamId}`, (query) => selectTeamMembers(query, teamId));
}

/** The people who can see a project: the assignee picker. */
export function useProjectViewers(projectId: string): SyncRow<'user'>[] {
  return useQuery(`viewers:${projectId}`, (query) => selectProjectViewers(query, projectId));
}

/** The people listed as members of a private project (not the owners, who see it without a membership). */
export function useProjectMembers(projectId: string): SyncRow<'user'>[] {
  return useQuery(`project-members:${projectId}`, (query) => selectProjectMembers(query, projectId));
}

/** How many issues of a project are assigned to a person: a function read at call time (when a dialog opens). */
export function useAssignedIssueCounter(): (projectId: string, userId: string) => number {
  const store = useStore();
  return useCallback(
    (projectId: string, userId: string) => countAssignedIssues(new Query(store), projectId, userId),
    [store],
  );
}

/** The person's role in the workspace; `null` until their membership is in the local copy. */
export function useWorkspaceRole(userId: string | null | undefined): SyncRow<'workspace_member'>['role'] | null {
  return useQuery(`role:${userId}`, (query) => (userId ? selectWorkspaceRole(query, userId) : null));
}

/**
 * Who holds a project prefix: a function read at call time (when a form is sent), not a subscription, because the
 * answer is only needed then. Every project of the workspace is in an owner's copy.
 */
export function usePrefixHolder(): (prefix: string) => string | undefined {
  const store = useStore();
  return useCallback((prefix: string) => selectPrefixHolder(new Query(store), prefix), [store]);
}

/** The teams the sidebar lists for a person. */
export function useSidebarTeams(userId: string | null | undefined): SyncRow<'team'>[] {
  return useQuery(`sidebar-teams:${userId}`, (query) => (userId ? selectSidebarTeams(query, userId) : []));
}

/** The dashboards the person made (#777). */
export function useOwnDashboards(userId: string | null | undefined): SyncRow<'dashboard'>[] {
  return useQuery(`own-dashboards:${userId}`, (query) => (userId ? selectOwnDashboards(query, userId) : []));
}

/** Others' dashboards shared with the person's teams (#777). */
export function useTeamDashboards(userId: string | null | undefined): TeamDashboard[] {
  return useQuery(`team-dashboards:${userId}`, (query) => (userId ? selectTeamDashboards(query, userId) : []));
}

/** The person's saved views by name: the sidebar's "Saved views" (F19). */
export function useSavedViews(userId: string | null | undefined): SyncRow<'saved_view'>[] {
  return useQuery(`saved-views:${userId}`, (query) => (userId ? selectSavedViews(query, userId) : []));
}

/** The views shared with the person's teams, by name: the sidebar's "Team views" (#444). */
export function useTeamViews(userId: string | null | undefined): TeamView[] {
  return useQuery(`team-views:${userId}`, (query) => (userId ? selectTeamViews(query, userId) : []));
}

/** A team's projects in the sidebar: visible to the person, not archived, Triage first. */
export function useSidebarProjects(teamId: string, userId: string | null | undefined): SyncRow<'project'>[] {
  return useQuery(`sidebar-projects:${teamId}:${userId}`, (query) =>
    userId ? selectSidebarProjects(query, teamId, userId) : [],
  );
}

export function useNewAssignmentCount(userId: string): number {
  return useQuery(`new-count:${userId}`, (query) => selectNewAssignmentCount(query, userId));
}

/** The issues the person has a new assignment on: a list asks once, and tells each row (F16). */
export function useNewAssignmentIssueIds(userId: string): string[] {
  return useQuery(`new-issues:${userId}`, (query) => selectNewAssignmentIssueIds(query, userId));
}

export function useHasNewAssignment(issueId: string, userId: string): boolean {
  return useQuery(`new:${issueId}:${userId}`, (query) => selectHasNewAssignment(query, issueId, userId));
}

export function useIssueLabels(issueId: string): SyncRow<'label'>[] {
  return useQuery(`labels:${issueId}`, (query) => selectIssueLabels(query, issueId));
}

/** The relations of an issue the person may read, each seen from this issue (P15); none while there is no identity. */
export function useIssueRelations(issueId: string, userId: string | null | undefined): IssueRelationEntry[] {
  return useQuery(`relations:${issueId}:${userId}`, (query) =>
    userId ? selectIssueRelations(query, issueId, userId) : [],
  );
}

/** Whether an issue has an open blocker the person can see (the "blocked" icon of a row or a card). */
export function useIsBlocked(issueId: string, userId: string | null | undefined): boolean {
  return useQuery(`blocked:${issueId}:${userId}`, (query) =>
    userId ? selectIsBlocked(query, issueId, userId) : false,
  );
}

/** The name and former-member mark of a comment's author. `null` while the directory has no entry for them. */
export function useCommentAuthor(userId: string): CommentAuthor | null {
  return useQuery(`comment-author:${userId}`, (query) => selectCommentAuthor(query, userId));
}

/** Comment IDs of an issue, oldest first. */
export function useCommentIds(issueId: string): readonly string[] {
  return useQuery(`comments:${issueId}`, (query) => query.ids('commentsByIssue', issueId));
}

/** The replies of a thread, by its first comment's ID, oldest first. */
export function useReplyIds(rootId: string): readonly string[] {
  return useQuery(`replies:${rootId}`, (query) => query.ids('repliesByComment', rootId));
}

/** The reactions on a comment, or with the issue's ID on its description, grouped by emoji. */
export function useReactionGroups(targetId: string, myId: string | null): readonly ReactionGroup[] {
  return useQuery(`reactions:${targetId}:${myId}`, (query) => selectReactionGroups(query, targetId, myId));
}

/** Comment IDs of a project update, oldest first. */
export function useUpdateCommentIds(updateId: string): readonly string[] {
  return useQuery(`update-comments:${updateId}`, (query) => query.ids('commentsByProjectUpdate', updateId));
}

export function useUpdateReactionGroups(targetId: string, myId: string | null): readonly ReactionGroup[] {
  return useQuery(`update-reactions:${targetId}:${myId}`, (query) => selectUpdateReactionGroups(query, targetId, myId));
}

/** The sub-issues of an issue, in list order (priority, then oldest first). */
export function useSubIssueIds(parentId: string): readonly string[] {
  return useQuery(`sub-issues:${parentId}`, (query) => query.ids('issuesByParent', parentId));
}

/** How many sub-issues an issue has and how many are Done. */
export function useSubIssueProgress(parentId: string): { done: number; total: number } {
  return useQuery(`sub-issue-progress:${parentId}`, (query) => selectSubIssueProgress(query, parentId));
}

/** Activity IDs of an issue, oldest first. */
export function useActivityIds(issueId: string): readonly string[] {
  return useQuery(`activity:${issueId}`, (query) => query.ids('activityByIssue', issueId));
}

/** Every label of the workspace by name: the labels picker's list. */
export function useLabels(): SyncRow<'label'>[] {
  return useQuery('labels', selectLabels);
}

/** The projects an issue of `projectId` can be moved to: the ones the person sees, grouped by team. */
export function useMoveTargets(userId: string | null | undefined, projectId: string): MoveTargets[] {
  return useQuery(`move-targets:${userId}:${projectId}`, (query) =>
    userId ? selectMoveTargets(query, userId, projectId) : [],
  );
}
