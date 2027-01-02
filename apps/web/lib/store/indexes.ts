/**
 * The in-memory indexes over the visible rows (confirmed copy plus optimistic layers). Each is updated per changed
 * row, never rebuilt, and says which topics a change touched so only the selectors reading them recompute.
 */
import {
  compareTeamStatuses,
  type IssuePriority,
  issuePrioritySchema,
  type SyncEntity,
  type SyncRow,
} from '@thrustq/shared';
import type { AnyRow, ReadonlyTables } from './tables';

const priorityRank = new Map<IssuePriority, number>(
  issuePrioritySchema.options.map((priority, rank) => [priority, rank]),
);

/** Issues in a list group or a board column: by priority (No priority last), then newest. */
export function compareIssues(a: SyncRow<'issue'>, b: SyncRow<'issue'>): number {
  return (
    (priorityRank.get(a.priority) ?? 0) - (priorityRank.get(b.priority) ?? 0) ||
    compareText(b.created_at, a.created_at) ||
    compareText(b.id, a.id)
  );
}

/** Oldest first: comments and Activity under an issue. */
export function compareCreated(a: { created_at: string; id: string }, b: { created_at: string; id: string }): number {
  return compareText(a.created_at, b.created_at) || compareText(a.id, b.id);
}

const NO_IDS: readonly string[] = Object.freeze([]);

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

type GroupDefinition<E extends SyncEntity> = {
  kind: 'group';
  entity: E;
  /** The group of a row; `null` leaves it out. */
  key: (row: SyncRow<E>) => string | null;
  /** Order of `groupIds`. */
  compare?: (a: SyncRow<E>, b: SyncRow<E>) => number;
  /** Fields `compare` reads: a change to one of them changes the group's order. */
  watch?: readonly (keyof SyncRow<E> & string)[];
};

type UniqueDefinition<E extends SyncEntity> = {
  kind: 'unique';
  entity: E;
  key: (row: SyncRow<E>) => string | null;
};

const group = <E extends SyncEntity>(definition: Omit<GroupDefinition<E>, 'kind'>): GroupDefinition<E> => ({
  kind: 'group',
  ...definition,
});
const unique = <E extends SyncEntity>(entity: E, key: (row: SyncRow<E>) => string | null): UniqueDefinition<E> => ({
  kind: 'unique',
  entity,
  key,
});

/** The cycle a `cycle_changed` or `cycle_rollover` entry names at `end`; `null` for any other entry, or no cycle. */
function cycleOfEntry(row: SyncRow<'activity_event'>, end: 'from' | 'to'): string | null {
  if (row.kind !== 'cycle_changed' && row.kind !== 'cycle_rollover') return null;
  const id = (row.data as { from?: unknown; to?: unknown })[end];
  return typeof id === 'string' ? id : null;
}

/** `user_id:issue_id`: how a person's manual choice about an issue is found. */
export const subscriptionKey = (userId: string, issueId: string) => `${userId}:${issueId}`;

/** `project_id:number`: how an issue key (`WEB-42`) is found once the prefix names a project. */
export const numberKey = (projectId: string, number: number) => `${projectId}:${number}`;

/** A number the server assigned. An optimistic `issue.create` may not have one yet (`WEB-?`). */
const assigned = (number: number) => Number.isInteger(number) && number > 0;

const issueOrder = { compare: compareIssues, watch: ['priority', 'created_at'] } as const;

/**
 * Every index. Group keys of issues include the status, so a list group or a board column is one group, kept in
 * display order, and a status change touches two groups only.
 */
export const INDEX_DEFINITIONS = {
  /** `project_id:status`. */
  issuesByProjectStatus: group({
    entity: 'issue',
    key: (row) => (row.archived_at ? null : `${row.project_id}:${row.status}`),
    ...issueOrder,
  }),
  /** `assignee_id:status`; unassigned issues are left out. */
  issuesByAssigneeStatus: group({
    entity: 'issue',
    key: (row) => (row.assignee_id && !row.archived_at ? `${row.assignee_id}:${row.status}` : null),
    ...issueOrder,
  }),
  /** `cycle_id:status`; issues in no cycle are left out. A cycle's list, board and progress read these groups. */
  issuesByCycleStatus: group({
    entity: 'issue',
    key: (row) => (row.cycle_id && !row.archived_at ? `${row.cycle_id}:${row.status}` : null),
    ...issueOrder,
  }),
  /** `creator_id:status`: the "Created" tab of My issues (#704). */
  issuesByCreatorStatus: group({
    entity: 'issue',
    key: (row) => (row.archived_at ? null : `${row.creator_id}:${row.status}`),
    ...issueOrder,
  }),
  /** A person's comments, on any issue: what they are subscribed to and acted on (#704). */
  commentsByAuthor: group({ entity: 'comment', key: (row) => row.author_id }),
  /**
   * What a person did, on any issue (#704). What happens by itself is nobody's act, though it names whoever turned it
   * on: auto-close, auto-archive, a cycle's rollover and what GitHub moved, written under the integration's maker.
   */
  activityByActor: group({
    entity: 'activity_event',
    key: (row) => {
      const { reason, via } = row.data as { reason?: unknown; via?: unknown };
      return row.kind === 'cycle_rollover' || reason === 'auto' || via === 'github' ? null : row.actor_id;
    },
  }),
  /** A person's own subscription rows, manual subscribes and unsubscribes (#704). */
  subscriptionsByUser: group({ entity: 'issue_subscription', key: (row) => row.user_id }),
  // Archived issues (#697) are in none of the three groups above, so no list or board shows them. They still count in
  // progress, and the Archive lists them.
  /** `project_id:status`. */
  archivedByProjectStatus: group({
    entity: 'issue',
    key: (row) => (row.archived_at ? `${row.project_id}:${row.status}` : null),
  }),
  /** `cycle_id:status`. */
  archivedByCycleStatus: group({
    entity: 'issue',
    key: (row) => (row.archived_at && row.cycle_id ? `${row.cycle_id}:${row.status}` : null),
  }),
  /** Sub-issues of an issue, oldest first: the order they were broken down in, and where the next one is added. */
  issuesByParent: group({ entity: 'issue', key: (row) => row.parent_id, compare: compareCreated }),
  /** The current key: `project_id:number`. */
  issueByNumber: unique('issue', (row) => (assigned(row.number) ? numberKey(row.project_id, row.number) : null)),
  /** Every key an issue had (and usually has): `project_id:number` of its alias rows. */
  aliasByNumber: unique('issue_alias', (row) => numberKey(row.project_id, row.number)),
  aliasesByIssue: group({ entity: 'issue_alias', key: (row) => row.issue_id }),
  /** Upper-case prefix. */
  projectByPrefix: unique('project', (row) => row.prefix.toUpperCase()),
  projectsByTeam: group({
    entity: 'project',
    key: (row) => row.team_id,
    compare: (a, b) => a.name.localeCompare(b.name) || compareText(a.id, b.id),
    watch: ['name'],
  }),
  /** A team's cycles, the earliest first: the cycle picker and the cycle pages. */
  cyclesByTeam: group({
    entity: 'cycle',
    key: (row) => row.team_id,
    compare: (a, b) => compareText(a.starts_on, b.starts_on) || a.number - b.number || compareText(a.id, b.id),
    watch: ['starts_on', 'number'],
  }),
  /** A project's milestones, the earliest target date first and those without one last. */
  milestonesByProject: group({
    entity: 'milestone',
    key: (row) => row.project_id,
    compare: (a, b) =>
      compareText(a.target_date ?? '9999', b.target_date ?? '9999') ||
      compareText(a.created_at, b.created_at) ||
      compareText(a.id, b.id),
    watch: ['target_date', 'created_at'],
  }),
  /** A project's updates, newest first: the first one is the project's health. */
  updatesByProject: group({
    entity: 'project_update',
    key: (row) => row.project_id,
    compare: (a, b) => compareText(b.created_at, a.created_at) || compareText(b.id, a.id),
    watch: ['created_at'],
  }),
  /** The projects of an initiative (#709), in the order they were added. Only those of visible projects are held. */
  linksByInitiative: group({
    entity: 'initiative_project',
    key: (row) => row.initiative_id,
    compare: compareCreated,
    watch: ['created_at'],
  }),
  /** The initiatives a project is in (#709). */
  linksByProject: group({
    entity: 'initiative_project',
    key: (row) => row.project_id,
    compare: compareCreated,
    watch: ['created_at'],
  }),
  /** An initiative's updates, newest first: the first one is the initiative's health. */
  updatesByInitiative: group({
    entity: 'initiative_update',
    key: (row) => row.initiative_id,
    compare: (a, b) => compareText(b.created_at, a.created_at) || compareText(b.id, a.id),
    watch: ['created_at'],
  }),
  /** `milestone_id:status`; issues in no milestone are left out. A milestone's progress counts these groups. */
  issuesByMilestoneStatus: group({
    entity: 'issue',
    key: (row) => (row.milestone_id ? `${row.milestone_id}:${row.status}` : null),
    ...issueOrder,
  }),
  teamMembersByTeam: group({ entity: 'team_member', key: (row) => row.team_id }),
  teamMembersByUser: group({ entity: 'team_member', key: (row) => row.user_id }),
  /** A team's statuses in workflow order (#714). */
  statusesByTeam: group({
    entity: 'team_status',
    key: (row) => row.team_id,
    compare: compareTeamStatuses,
    watch: ['category', 'position'],
  }),
  projectMembersByProject: group({ entity: 'project_member', key: (row) => row.project_id }),
  workspaceMemberByUser: unique('workspace_member', (row) => row.user_id),
  /** Current members (not removed) by workspace. Former members stay in the table for their names. */
  currentMembersByWorkspace: group({
    entity: 'workspace_member',
    key: (row) => (row.removed_at === null ? row.workspace_id : null),
  }),
  /** Current owners by workspace: they see every team and project. */
  currentOwnersByWorkspace: group({
    entity: 'workspace_member',
    key: (row) => (row.removed_at === null && row.role === 'owner' ? row.workspace_id : null),
  }),
  labelsByIssue: group({ entity: 'issue_label', key: (row) => row.issue_id }),
  commentsByIssue: group({
    entity: 'comment',
    key: (row) => row.issue_id,
    compare: compareCreated,
    watch: ['created_at'],
  }),
  /** The replies of a thread, by its first comment (also when that one is deleted), oldest first. */
  repliesByComment: group({
    entity: 'comment',
    key: (row) => row.parent_id,
    compare: compareCreated,
    watch: ['created_at'],
  }),
  // Comments on documents (#710), as those of issues.
  commentsByDocument: group({
    entity: 'document_comment',
    key: (row) => row.document_id,
    compare: compareCreated,
    watch: ['created_at'],
  }),
  repliesByDocumentComment: group({
    entity: 'document_comment',
    key: (row) => row.parent_id,
    compare: compareCreated,
    watch: ['created_at'],
  }),
  /** Reactions by what they are on: the comment, or for the description the issue. Oldest first. */
  reactionsByTarget: group({
    entity: 'reaction',
    key: (row) => row.comment_id ?? row.issue_id,
    compare: compareCreated,
    watch: ['created_at'],
  }),
  /** The comments of a project update (#775), oldest first. */
  commentsByProjectUpdate: group({
    entity: 'project_update_comment',
    key: (row) => row.project_update_id,
    compare: compareCreated,
    watch: ['created_at'],
  }),
  /** Reactions on project updates by what they are on: the comment, or else the update. Oldest first. */
  updateReactionsByTarget: group({
    entity: 'project_update_reaction',
    key: (row) => row.comment_id ?? row.project_update_id,
    compare: compareCreated,
    watch: ['created_at'],
  }),
  activityByIssue: group({
    entity: 'activity_event',
    key: (row) => row.issue_id,
    compare: compareCreated,
    watch: ['created_at'],
  }),
  // The entries that name a cycle, by the one an issue went to and the one it left: which issues were ever in a
  // cycle, for its burn-up (#705).
  activityByCycleTo: group({ entity: 'activity_event', key: (row) => cycleOfEntry(row, 'to') }),
  activityByCycleFrom: group({ entity: 'activity_event', key: (row) => cycleOfEntry(row, 'from') }),
  /** Relations by the issue that blocks, or is a duplicate of, the other (`issue_id`); a related pair is stored once. */
  relationsByIssue: group({ entity: 'issue_relation', key: (row) => row.issue_id }),
  /** The same rows by the other end (`related_issue_id`), so an issue finds every relation that names it. */
  relationsByRelated: group({ entity: 'issue_relation', key: (row) => row.related_issue_id }),
  /** The pull requests and commits linked to an issue, oldest first. */
  gitLinksByIssue: group({
    entity: 'issue_git_link',
    key: (row) => row.issue_id,
    compare: compareCreated,
    watch: ['created_at'],
  }),
  /** The GitHub issue an issue is synced with, if any. */
  githubByIssue: group({ entity: 'issue_github', key: (row) => row.issue_id }),
  refsByActivity: group({ entity: 'activity_event_ref', key: (row) => row.activity_event_id }),
  markersByIssue: group({ entity: 'assignment_marker', key: (row) => row.issue_id }),
  /** Markers not seen yet, by person: the count next to My issues. */
  unseenMarkersByUser: group({
    entity: 'assignment_marker',
    key: (row) => (row.assignment_seen_at === null ? row.user_id : null),
  }),
  // The Inbox (#436). `user_id`, `issue_id` and `type` of a notification never change, so these groups change only
  // when a row comes or goes (or, for the unread one, is read).
  /** A person's notifications, newest first: the Inbox's list. */
  notificationsByUser: group({
    entity: 'notification',
    key: (row) => row.user_id,
    compare: (a, b) => compareText(b.created_at, a.created_at) || compareText(b.id, a.id),
    watch: ['created_at'],
  }),
  /** A person's unread notifications: the Inbox's count. */
  unreadNotificationsByUser: group({
    entity: 'notification',
    key: (row) => (row.read_at === null ? row.user_id : null),
  }),
  /** A person's notifications that have a snooze, running or past (#704): the only ones time changes. */
  snoozedNotificationsByUser: group({
    entity: 'notification',
    key: (row) => (row.snoozed_until === null ? null : row.user_id),
  }),
  /** A person's archived notifications, which the Inbox leaves out. */
  archivedNotificationsByUser: group({
    entity: 'notification',
    key: (row) => (row.archived_at === null ? null : row.user_id),
  }),
  /** A person's reminder on an issue (`user_id:issue_id`): at most one. */
  reminderByUserIssue: unique('issue_reminder', (row) => subscriptionKey(row.user_id, row.issue_id)),
  // Subscribing to an issue (#442).
  /** A person's own subscription row for an issue (`user_id:issue_id`): at most one, flipped in place. */
  subscriptionByUserIssue: unique('issue_subscription', (row) => subscriptionKey(row.user_id, row.issue_id)),
} as const;

export type IndexName = keyof typeof INDEX_DEFINITIONS;
export type GroupIndexName = {
  [N in IndexName]: (typeof INDEX_DEFINITIONS)[N] extends { kind: 'group' } ? N : never;
}[IndexName];
export type UniqueIndexName = Exclude<IndexName, GroupIndexName>;

/** The topic of one row. */
export const rowTopic = (entity: SyncEntity, id: string) => `r:${entity}:${id}`;
/** The topic of every row of an entity: any change to any of them. */
export const entityTopic = (entity: SyncEntity) => `e:${entity}`;
export const indexTopic = (index: IndexName, key: string) => `i:${index}:${key}`;

type Runtime = {
  name: IndexName;
  kind: 'group' | 'unique';
  key: (row: AnyRow) => string | null;
  compare?: (a: AnyRow, b: AnyRow) => number;
  watch: readonly string[];
};

/** Keeps every index for the visible tables. */
export class Indexes {
  private readonly byEntity = new Map<SyncEntity, Runtime[]>();
  private readonly groups = new Map<GroupIndexName, Map<string, Set<string>>>();
  /**
   * The rows claiming each key, the latest last: it holds the key. An optimistic write can claim a key a row already
   * has, which gets it back when the later one leaves.
   */
  private readonly uniques = new Map<UniqueIndexName, Map<string, string[]>>();
  /** Sorted IDs per group topic, valid while the topic's version is the one stored. Kept for emptied groups. */
  private readonly sorted = new Map<string, { version: number; ids: readonly string[] }>();

  constructor(private readonly visible: ReadonlyTables) {
    for (const [name, definition] of Object.entries(INDEX_DEFINITIONS) as [
      IndexName,
      Runtime & GroupDefinition<SyncEntity>,
    ][]) {
      const runtime: Runtime = {
        name,
        kind: definition.kind,
        key: definition.key as Runtime['key'],
        compare: definition.compare as Runtime['compare'],
        watch: definition.watch ?? [],
      };
      const list = this.byEntity.get(definition.entity) ?? [];
      list.push(runtime);
      this.byEntity.set(definition.entity, list);
      if (definition.kind === 'group') this.groups.set(name as GroupIndexName, new Map());
      else this.uniques.set(name as UniqueIndexName, new Map());
    }
  }

  /** Moves one row from `before` to `after` (either may be absent) and adds the topics that changed to `touched`. */
  update(
    entity: SyncEntity,
    id: string,
    before: AnyRow | undefined,
    after: AnyRow | undefined,
    touched: { add(topic: string): unknown },
  ) {
    for (const index of this.byEntity.get(entity) ?? []) {
      const oldKey = before ? index.key(before) : null;
      const newKey = after ? index.key(after) : null;
      if (index.kind === 'unique') {
        if (oldKey === newKey) continue;
        const map = this.uniques.get(index.name as UniqueIndexName) as Map<string, string[]>;
        if (oldKey !== null) {
          const claims = (map.get(oldKey) ?? []).filter((claim) => claim !== id);
          if (claims.length > 0) map.set(oldKey, claims);
          else map.delete(oldKey);
          touched.add(indexTopic(index.name, oldKey));
        }
        if (newKey !== null) {
          map.set(newKey, [...(map.get(newKey) ?? []), id]);
          touched.add(indexTopic(index.name, newKey));
        }
        continue;
      }
      const groups = this.groups.get(index.name as GroupIndexName) as Map<string, Set<string>>;
      if (oldKey !== newKey) {
        if (oldKey !== null) {
          const members = groups.get(oldKey);
          members?.delete(id);
          if (members?.size === 0) groups.delete(oldKey);
          touched.add(indexTopic(index.name, oldKey));
        }
        if (newKey !== null) {
          const members = groups.get(newKey) ?? new Set();
          members.add(id);
          groups.set(newKey, members);
          touched.add(indexTopic(index.name, newKey));
        }
      } else if (newKey !== null && before && after && index.watch.some((field) => before[field] !== after[field])) {
        touched.add(indexTopic(index.name, newKey));
      }
    }
  }

  /** The row ID a unique index holds under `key`. */
  unique(index: UniqueIndexName, key: string): string | undefined {
    return this.uniques.get(index)?.get(key)?.at(-1);
  }

  /** The IDs in a group, sorted by the index's order. The same array until the group changes. */
  groupIds(index: GroupIndexName, key: string, version: number): readonly string[] {
    const topic = indexTopic(index, key);
    const cached = this.sorted.get(topic);
    if (cached && cached.version === version) return cached.ids;
    const members = this.groups.get(index)?.get(key);
    if (!members) {
      this.sorted.delete(topic);
      return NO_IDS;
    }
    let ids: readonly string[] = [...members];
    const definition = INDEX_DEFINITIONS[index] as GroupDefinition<SyncEntity>;
    if (definition.compare && ids.length > 1) {
      const compare = definition.compare as (a: AnyRow, b: AnyRow) => number;
      const table = this.visible[definition.entity] as ReadonlyMap<string, AnyRow>;
      ids = [...ids].sort((a, b) => compare(table.get(a) as AnyRow, table.get(b) as AnyRow));
    }
    this.sorted.set(topic, { version, ids });
    return ids;
  }
}
