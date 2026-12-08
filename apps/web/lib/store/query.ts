/**
 * Selectors: pure functions of a `Query`, which records the topics they read. A `Selection` caches the result until
 * one of those topics changes, so a component re-renders only when its own data did.
 */
import {
  type IssueStatus,
  issueStatusSchema,
  PROJECT_PREFIX_PATTERN,
  type SyncEntity,
  type SyncRow,
} from '@thrustq/shared';
import {
  compareIssues,
  entityTopic,
  type GroupIndexName,
  indexTopic,
  numberKey,
  rowTopic,
  type UniqueIndexName,
} from './indexes';
import { STATUS_TOPIC, type Store, type StoreStatus } from './store';

/** Reads from the store, remembering each topic read and its version. */
export class Query {
  readonly deps = new Map<string, number>();

  constructor(private readonly store: Store) {}

  private track(topic: string): void {
    if (!this.deps.has(topic)) this.deps.set(topic, this.store.version(topic));
  }

  status(): StoreStatus {
    this.track(STATUS_TOPIC);
    return this.store.status;
  }

  row<E extends SyncEntity>(entity: E, id: string): SyncRow<E> | undefined {
    this.track(rowTopic(entity, id));
    return this.store.row(entity, id);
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
  'in_progress',
  'in_review',
  'todo',
  'backlog',
  'done',
  'canceled',
] as const satisfies readonly IssueStatus[];

/** Board columns, pickers and filters: workflow order. */
export const WORKFLOW_STATUS_ORDER: readonly IssueStatus[] = issueStatusSchema.options;

/** Whose issues a list or board shows. */
export type IssueScope = { projectId: string } | { teamId: string } | { assigneeId: string };

/** A list group or a board column: issue IDs by priority, then newest. */
export type IssueGroup = { status: IssueStatus; issueIds: readonly string[] };

function mergeIssueIds(query: Query, lists: readonly (readonly string[])[]): readonly string[] {
  const nonEmpty = lists.filter((ids) => ids.length > 0);
  if (nonEmpty.length <= 1) return nonEmpty[0] ?? [];
  const row = (id: string) => query.peek('issue', id) as SyncRow<'issue'>;
  return nonEmpty.flat().sort((a, b) => compareIssues(row(a), row(b)));
}

/**
 * Issues of a project, a team (all its projects in the local copy) or an assignee, one group per status in `order`,
 * empty groups included. Each group reads its own index entry: no scan of all issues.
 */
export function selectIssueGroups(
  query: Query,
  scope: IssueScope,
  order: readonly IssueStatus[] = LIST_STATUS_ORDER,
): IssueGroup[] {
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
  const projects = query.ids('projectsByTeam', scope.teamId);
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

/** The teams a person is in, by name: the sidebar. */
export function selectTeamsOf(query: Query, userId: string): SyncRow<'team'>[] {
  const teams: SyncRow<'team'>[] = [];
  for (const memberId of query.ids('teamMembersByUser', userId)) {
    const member = query.row('team_member', memberId);
    const team = member && query.row('team', member.team_id);
    if (team) teams.push(team);
  }
  return teams.sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1));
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

/** New assignments not seen yet: the count next to My issues. */
export function selectNewAssignmentCount(query: Query, userId: string): number {
  return query.ids('unseenMarkersByUser', userId).length;
}

/** Whether an issue carries the "new" marker for a person: the dot on its row in My issues. */
export function selectHasNewAssignment(query: Query, issueId: string, userId: string): boolean {
  return query.ids('markersByIssue', issueId).some((id) => {
    const marker = query.row('assignment_marker', id);
    return marker?.user_id === userId && marker.assignment_seen_at === null;
  });
}

/** An issue's labels, by name. */
export function selectIssueLabels(query: Query, issueId: string): SyncRow<'label'>[] {
  const labels: SyncRow<'label'>[] = [];
  for (const id of query.ids('labelsByIssue', issueId)) {
    const link = query.row('issue_label', id);
    const label = link && query.row('label', link.label_id);
    if (label) labels.push(label);
  }
  return labels.sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1));
}
