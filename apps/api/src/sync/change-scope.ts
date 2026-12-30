import { type SyncEntity, syncEntities } from '@thrustq/shared';
import { eq, type SQL, type SQLWrapper, sql } from 'drizzle-orm';
import { alias, type PgTable } from 'drizzle-orm/pg-core';
import { type Client, isAnyUuid } from '../database/database.js';
import {
  activityEvent,
  activityEventRef,
  assignmentMarker,
  comment,
  cycle,
  dashboard,
  document,
  documentComment,
  documentTemplate,
  favorite,
  gitSettings,
  groupCollapse,
  initiative,
  initiativeProject,
  initiativeUpdate,
  issue,
  issueAlias,
  issueGithub,
  issueGitLink,
  issueLabel,
  issueRelation,
  issueReminder,
  issueSubscription,
  issueTemplate,
  label,
  milestone,
  notification,
  notificationPreference,
  pageNotification,
  pageSubscription,
  project,
  projectMember,
  projectUpdate,
  projectUpdateComment,
  projectUpdateReaction,
  reaction,
  savedView,
  team,
  teamMember,
  teamStatus,
  user,
  workspace,
  workspaceMember,
} from '../database/schema.js';

// The sync scope of every synced row (data-model.md, "Sync scopes"; sync-protocol.md, "Rows on the wire"). This is
// the one place that decides which scope columns a change gets, so a mutation handler never sets them itself: it
// names the rows, and the scope comes from their columns and their parents' **current** rows in the database.
// The pull's snapshot and its consistency check ("a row's scope is what the change writer would write for an upsert
// of it now") use the same functions.

/** The scope columns of a change. `null` is "not filtered by this". */
export interface ChangeScope {
  readonly projectId: string | null;
  readonly refProjectId: string | null;
  readonly teamId: string | null;
  readonly userId: string | null;
}

/** One change row to write, without its `seq` and `op`. */
export interface ChangeTarget extends ChangeScope {
  readonly workspaceId: string;
  readonly entityId: string;
  /** The row belongs to an issue in the trash: the change writer records a `delete`, whatever the caller asked for. */
  readonly gone?: true;
}

/**
 * The scopes of the data model ("Sync scopes"): who receives a row. `workspace`: every current member. `team`: the
 * team's members and the owners. `project`: who can see the project, and with a reference, the named project too.
 * `user`: that person only, and for a row under an issue, only while they can see its project. `shared`: a saved view
 * (P5, #444), in the user scope while it is personal and in the team scope (with its project, when it is a view of
 * one) while it is shared with a team. `template`: an issue template (#703), a document or a comment on one (#710),
 * in the project scope when it names a project, else in the team scope when it is a team's, else in the workspace
 * scope.
 */
export type SyncScope = 'workspace' | 'team' | 'project' | 'user' | 'shared' | 'template';

type ColumnRule = 'always' | 'maybe' | 'never';

/** The scope columns each scope sets: `always`, `maybe` (a reference, or the project of a row under an issue) or never. */
export const scopeColumnRules: { readonly [S in SyncScope]: { readonly [C in keyof ChangeScope]: ColumnRule } } = {
  workspace: { projectId: 'never', refProjectId: 'never', teamId: 'never', userId: 'never' },
  team: { projectId: 'never', refProjectId: 'never', teamId: 'always', userId: 'never' },
  project: { projectId: 'always', refProjectId: 'maybe', teamId: 'never', userId: 'never' },
  // `teamId`: a row about a team's document (#810); at most one of it and `projectId`, which `scopeViolations` checks.
  user: { projectId: 'maybe', refProjectId: 'never', teamId: 'maybe', userId: 'always' },
  // Either the person's own (`userId` alone), or a team's (`teamId`, and `projectId` for a view of a project), never both:
  // `scopeViolations` checks that pair, the table can only say each column may be set.
  shared: { projectId: 'maybe', refProjectId: 'never', teamId: 'maybe', userId: 'maybe' },
  // At most one of `projectId` and `teamId`: `scopeViolations` checks that.
  template: { projectId: 'maybe', refProjectId: 'never', teamId: 'maybe', userId: 'never' },
};

/**
 * **The registration point of the sync scopes.** Each synced entity's scope; a new one fails to compile until it is
 * here. A feature that adds a synced table (#90 organization data, #121 markers, #128 saved views) adds its entity to
 * the shared list and its row schema, its table to `syncTables`, then registers it here with a change-writer rule
 * (`scopes`) and a scope query (`scopeQueries`) below. The pull needs nothing else: its filter, snapshot, purge and
 * consistency check work on the scope columns. Every change target is checked against its scope's columns
 * (`scopeColumnRules`), so a rule that sets a column its scope doesn't have fails the write, and `change-scope.spec.ts`
 * fails with it.
 */
export const syncScopeOf: { readonly [E in SyncEntity]: SyncScope } = {
  workspace: 'workspace',
  user: 'workspace',
  workspace_member: 'workspace',
  label: 'workspace',
  team: 'team',
  team_member: 'team',
  team_status: 'team',
  cycle: 'team',
  project: 'project',
  project_member: 'project',
  milestone: 'project',
  project_update: 'project',
  project_update_comment: 'project',
  project_update_reaction: 'project',
  initiative: 'workspace',
  // The project's, not the initiative's: who can't see a project never learns that an initiative holds it (#709).
  initiative_project: 'project',
  initiative_update: 'workspace',
  issue: 'project',
  issue_alias: 'project',
  issue_label: 'project',
  issue_relation: 'project',
  comment: 'project',
  reaction: 'project',
  activity_event: 'project',
  activity_event_ref: 'project',
  assignment_marker: 'user',
  saved_view: 'shared',
  dashboard: 'shared',
  notification: 'user',
  page_notification: 'user',
  page_subscription: 'user',
  issue_subscription: 'user',
  issue_reminder: 'user',
  notification_preference: 'user',
  group_collapse: 'user',
  favorite: 'user',
  issue_git_link: 'project',
  issue_github: 'project',
  git_settings: 'workspace',
  issue_template: 'template',
  document: 'template',
  document_comment: 'template',
  document_template: 'template',
};

/**
 * The entities of the user scope. The pull reads all of them with one statement, so a new one costs it none: registering
 * it above is enough.
 */
export const userScopeEntities: readonly SyncEntity[] = syncEntities.filter((entity) => syncScopeOf[entity] === 'user');

/** The columns of `scope` that `entity`'s scope doesn't allow: set where it is `never`, or unset where `always`. */
export function scopeViolations(entity: SyncEntity, scope: ChangeScope): (keyof ChangeScope)[] {
  const kind = syncScopeOf[entity];
  const rules = scopeColumnRules[kind];
  if (kind === 'shared') {
    // Personal: the person only. Shared: the team, and the project of a view of one, no person.
    const personal = scope.userId !== null;
    return (Object.keys(rules) as (keyof ChangeScope)[]).filter((column) => {
      const set = scope[column] !== null;
      if (column === 'userId') return set === (scope.teamId !== null);
      if (column === 'teamId') return set === personal;
      if (column === 'projectId') return set && personal;
      return set;
    });
  }
  return (Object.keys(rules) as (keyof ChangeScope)[]).filter((column) => {
    const set = scope[column] !== null;
    if (column === 'teamId' && set && scope.projectId !== null && (kind === 'template' || kind === 'user')) return true;
    return (rules[column] === 'never' && set) || (rules[column] === 'always' && !set);
  });
}

/** Throws when a target doesn't have the columns of its entity's scope: a scope rule that disagrees with its registration. */
function checked<T extends ChangeTarget>(entity: SyncEntity, targets: T[]): T[] {
  for (const target of targets) {
    const wrong = scopeViolations(entity, target);
    if (wrong.length > 0) {
      throw new Error(
        `Change writer: ${entity} ${target.entityId} is in the ${syncScopeOf[entity]} scope, but its rule gives it ${wrong.join(', ')} wrong`,
      );
    }
  }
  return targets;
}

/**
 * The columns of each entity's own row that its scope depends on. A full Drizzle row (`Comment`, `IssueAlias`, …)
 * has them, so a handler can pass what `delete … returning()` gave it.
 */
export interface ScopeRows {
  workspace: { id: string };
  /** Fanned out to every workspace the person is or was a member of. */
  user: { id: string };
  workspace_member: { id: string; workspaceId: string };
  label: { id: string; workspaceId: string };
  team: { id: string; workspaceId: string };
  team_member: { id: string; teamId: string };
  team_status: { id: string; teamId: string };
  cycle: { id: string; teamId: string };
  project: { id: string; workspaceId: string };
  project_member: { id: string; projectId: string };
  milestone: { id: string; workspaceId: string; projectId: string };
  project_update: { id: string; workspaceId: string; projectId: string };
  project_update_comment: { id: string; workspaceId: string; projectId: string };
  project_update_reaction: { id: string; workspaceId: string; projectId: string };
  initiative: { id: string; workspaceId: string };
  initiative_project: { id: string; workspaceId: string; projectId: string };
  initiative_update: { id: string; workspaceId: string };
  /** `projectId` is the issue's project: the current one for an upsert, the old one for a move's delete. */
  issue: { id: string; projectId: string; deletedAt?: Date | null };
  /** `projectId` is the alias's project, not necessarily the issue's. */
  issue_alias: { id: string; issueId: string; projectId: string };
  issue_label: { id: string; issueId: string };
  /** Project, with a reference: the project of `issueId`, and the project of `relatedIssueId` when it is another one. */
  issue_relation: { id: string; issueId: string; relatedIssueId: string };
  comment: { id: string; issueId: string };
  reaction: { id: string; issueId: string };
  activity_event: { id: string; issueId: string };
  /** `projectId` is the project the reference names. */
  activity_event_ref: { id: string; activityEventId: string; projectId: string };
  assignment_marker: { id: string; issueId: string; userId: string };
  /**
   * `sharedWithTeamId` is the team the view is shared with, null while personal. `projectId` is the view's project, which
   * only a shared view's scope names.
   */
  saved_view: {
    id: string;
    workspaceId: string;
    userId: string;
    sharedWithTeamId: string | null;
    projectId: string | null;
  };
  dashboard: { id: string; workspaceId: string; userId: string; sharedWithTeamId: string | null };
  /** The issue's project comes from `issueId`; the row is the person's own. */
  notification: { id: string; issueId: string; userId: string };
  /** A document's place comes from `documentId`; the row is the person's own. */
  page_notification: { id: string; workspaceId: string; userId: string; documentId: string | null };
  page_subscription: { id: string; workspaceId: string; userId: string; documentId: string | null };
  issue_subscription: { id: string; issueId: string; userId: string };
  issue_reminder: { id: string; issueId: string; userId: string };
  notification_preference: { id: string; workspaceId: string; userId: string };
  group_collapse: { id: string; workspaceId: string; userId: string };
  favorite: { id: string; workspaceId: string; userId: string };
  issue_git_link: { id: string; issueId: string };
  issue_github: { id: string; issueId: string };
  git_settings: { id: string; workspaceId: string };
  issue_template: { id: string; workspaceId: string; teamId: string | null; projectId: string | null };
  /** `teamId` and `projectId` are the place the change is for: the old one for a move's delete. */
  document: {
    id: string;
    workspaceId: string;
    teamId: string | null;
    projectId: string | null;
    deletedAt?: Date | null;
  };
  /** The scope is its document's **current** place. */
  document_comment: { id: string; documentId: string; deletedAt?: Date | null };
  document_template: { id: string; workspaceId: string; teamId: string | null };
}

// Every synced entity has a scope rule: this fails to compile when the shared list gains one.
type Covers<T extends Record<SyncEntity, { id: string }>> = T;
export type ScopeRowsCoverEveryEntity = Covers<ScopeRows>;

interface EntityScope<E extends SyncEntity> {
  /** Reads the scope columns of the current rows. Every id must exist. */
  load(client: Client, ids: readonly string[]): Promise<ScopeRows[E][]>;
  /** The change rows for these rows: one each, or one per workspace for `user`. */
  targets(client: Client, rows: readonly ScopeRows[E][]): Promise<ChangeTarget[]>;
}

const NO_SCOPE: ChangeScope = { projectId: null, refProjectId: null, teamId: null, userId: null };

function target(entityId: string, workspaceId: string, scope: Partial<ChangeScope> = {}, gone = false): ChangeTarget {
  return { ...NO_SCOPE, ...scope, entityId, workspaceId, ...(gone && { gone }) };
}

function found<K, V>(map: ReadonlyMap<K, V>, key: K, what: string): V {
  const value = map.get(key);
  if (value === undefined) throw new Error(`Change writer: ${what} ${String(key)} does not exist`);
  return value;
}

const unique = (values: readonly string[]) => [...new Set(values)];

/** Workspace of each project. */
async function projectsById(client: Client, ids: readonly string[]) {
  const rows = ids.length
    ? await client
        .select({ id: project.id, workspaceId: project.workspaceId })
        .from(project)
        .where(isAnyUuid(project.id, ids))
    : [];
  return new Map(rows.map((row) => [row.id, row.workspaceId]));
}

/** Workspace of each team. */
async function teamsById(client: Client, ids: readonly string[]) {
  const rows = ids.length
    ? await client.select({ id: team.id, workspaceId: team.workspaceId }).from(team).where(isAnyUuid(team.id, ids))
    : [];
  return new Map(rows.map((row) => [row.id, row.workspaceId]));
}

interface IssuePlace {
  readonly workspaceId: string;
  /** The issue's current project: the scope of every row under it. */
  readonly projectId: string;
  readonly deleted: boolean;
}

/** Whether the issue of a joined query is in the trash. */
const inTrash = sql<boolean>`${issue.deletedAt} is not null`;

async function issuesById(client: Client, ids: readonly string[]): Promise<Map<string, IssuePlace>> {
  const rows = ids.length
    ? await client
        .select({ id: issue.id, projectId: issue.projectId, workspaceId: project.workspaceId, deleted: inTrash })
        .from(issue)
        .innerJoin(project, eq(project.id, issue.projectId))
        .where(isAnyUuid(issue.id, ids))
    : [];
  return new Map(rows.map(({ id, ...place }) => [id, place]));
}

async function activityEventsById(client: Client, ids: readonly string[]): Promise<Map<string, IssuePlace>> {
  const rows = ids.length
    ? await client
        .select({
          id: activityEvent.id,
          projectId: issue.projectId,
          workspaceId: project.workspaceId,
          deleted: inTrash,
        })
        .from(activityEvent)
        .innerJoin(issue, eq(issue.id, activityEvent.issueId))
        .innerJoin(project, eq(project.id, issue.projectId))
        .where(isAnyUuid(activityEvent.id, ids))
    : [];
  return new Map(rows.map(({ id, ...place }) => [id, place]));
}

/** Every workspace each person is or was a member of, in id order. */
async function workspacesOfUsers(client: Client, ids: readonly string[]): Promise<Map<string, string[]>> {
  const rows = ids.length
    ? await client
        .select({ userId: workspaceMember.userId, workspaceId: workspaceMember.workspaceId })
        .from(workspaceMember)
        .where(isAnyUuid(workspaceMember.userId, ids))
        .orderBy(workspaceMember.workspaceId)
    : [];
  const result = new Map<string, string[]>();
  for (const { userId, workspaceId } of rows) result.set(userId, [...(result.get(userId) ?? []), workspaceId]);
  return result;
}

/** A row under an issue: the issue's current project. */
function underIssue<
  E extends 'issue_label' | 'comment' | 'reaction' | 'activity_event' | 'issue_git_link' | 'issue_github',
>(load: EntityScope<E>['load']): EntityScope<E> {
  return {
    load,
    async targets(client, rows) {
      const issues = await issuesById(
        client,
        rows.map((row) => row.issueId),
      );
      return rows.map((row) => {
        const { workspaceId, projectId, deleted } = found(issues, row.issueId, 'issue');
        return target(row.id, workspaceId, { projectId }, deleted);
      });
    },
  };
}

/** A row of one person about an issue: that person's user scope, and the issue's current project. */
async function underIssueOfUser(
  client: Client,
  rows: readonly { id: string; issueId: string; userId: string }[],
): Promise<ChangeTarget[]> {
  const issues = await issuesById(
    client,
    rows.map((row) => row.issueId),
  );
  return rows.map((row) => {
    const { workspaceId, projectId, deleted } = found(issues, row.issueId, 'issue');
    return target(row.id, workspaceId, { projectId, userId: row.userId }, deleted);
  });
}

/**
 * A row of one person about an initiative or a document (#810): that person's user scope, and for a document its current
 * place, so who loses the place loses the row. One about a document in the trash is gone until it comes back.
 */
async function underPageOfUser(
  client: Client,
  rows: readonly { id: string; workspaceId: string; userId: string; documentId: string | null }[],
): Promise<ChangeTarget[]> {
  const ids = unique(rows.flatMap((row) => row.documentId ?? []));
  const documents = ids.length
    ? await client
        .select({
          id: document.id,
          teamId: document.teamId,
          projectId: document.projectId,
          deletedAt: document.deletedAt,
        })
        .from(document)
        .where(isAnyUuid(document.id, ids))
    : [];
  const places = new Map(documents.map((row) => [row.id, row]));
  return rows.map((row) => {
    if (row.documentId === null) return target(row.id, row.workspaceId, { userId: row.userId });
    const { teamId, projectId, deletedAt } = found(places, row.documentId, 'document');
    return target(row.id, row.workspaceId, { teamId, projectId, userId: row.userId }, deletedAt !== null);
  });
}

/** The change row of a saved view: the person's own while personal, the team's (and the project's) while shared. */
function savedViewTarget(row: ScopeRows['saved_view']): ChangeTarget {
  if (row.sharedWithTeamId === null) return target(row.id, row.workspaceId, { userId: row.userId });
  return target(row.id, row.workspaceId, { teamId: row.sharedWithTeamId, projectId: row.projectId });
}

/** The change row of a dashboard: its creator's while personal, the team's while shared. */
function dashboardTarget(row: ScopeRows['dashboard']): ChangeTarget {
  if (row.sharedWithTeamId === null) return target(row.id, row.workspaceId, { userId: row.userId });
  return target(row.id, row.workspaceId, { teamId: row.sharedWithTeamId });
}

/** The scope rule of each entity: the "Sync scopes" table of the data model, row by row. */
const scopes: { [E in SyncEntity]: EntityScope<E> } = {
  // Workspace scope: no column set, every current member.
  workspace: {
    load: (client, ids) => client.select({ id: workspace.id }).from(workspace).where(isAnyUuid(workspace.id, ids)),
    targets: async (_client, rows) => rows.map((row) => target(row.id, row.id)),
  },
  user: {
    load: (client, ids) => client.select({ id: user.id }).from(user).where(isAnyUuid(user.id, ids)),
    async targets(client, rows) {
      const workspaces = await workspacesOfUsers(
        client,
        rows.map((row) => row.id),
      );
      return rows.flatMap((row) => (workspaces.get(row.id) ?? []).map((workspaceId) => target(row.id, workspaceId)));
    },
  },
  workspace_member: {
    load: (client, ids) =>
      client
        .select({ id: workspaceMember.id, workspaceId: workspaceMember.workspaceId })
        .from(workspaceMember)
        .where(isAnyUuid(workspaceMember.id, ids)),
    targets: async (_client, rows) => rows.map((row) => target(row.id, row.workspaceId)),
  },
  label: {
    load: (client, ids) =>
      client.select({ id: label.id, workspaceId: label.workspaceId }).from(label).where(isAnyUuid(label.id, ids)),
    targets: async (_client, rows) => rows.map((row) => target(row.id, row.workspaceId)),
  },

  // Team scope: `team_id`.
  team: {
    load: (client, ids) =>
      client.select({ id: team.id, workspaceId: team.workspaceId }).from(team).where(isAnyUuid(team.id, ids)),
    targets: async (_client, rows) => rows.map((row) => target(row.id, row.workspaceId, { teamId: row.id })),
  },
  team_member: {
    load: (client, ids) =>
      client
        .select({ id: teamMember.id, teamId: teamMember.teamId })
        .from(teamMember)
        .where(isAnyUuid(teamMember.id, ids)),
    async targets(client, rows) {
      const teams = await teamsById(
        client,
        rows.map((row) => row.teamId),
      );
      return rows.map((row) => target(row.id, found(teams, row.teamId, 'team'), { teamId: row.teamId }));
    },
  },

  team_status: {
    load: (client, ids) =>
      client
        .select({ id: teamStatus.id, teamId: teamStatus.teamId })
        .from(teamStatus)
        .where(isAnyUuid(teamStatus.id, ids)),
    async targets(client, rows) {
      const teams = await teamsById(
        client,
        rows.map((row) => row.teamId),
      );
      return rows.map((row) => target(row.id, found(teams, row.teamId, 'team'), { teamId: row.teamId }));
    },
  },

  cycle: {
    load: (client, ids) =>
      client.select({ id: cycle.id, teamId: cycle.teamId }).from(cycle).where(isAnyUuid(cycle.id, ids)),
    async targets(client, rows) {
      const teams = await teamsById(
        client,
        rows.map((row) => row.teamId),
      );
      return rows.map((row) => target(row.id, found(teams, row.teamId, 'team'), { teamId: row.teamId }));
    },
  },

  // Project scope: `project_id`, for rows under an issue the issue's current project.
  project: {
    load: (client, ids) =>
      client
        .select({ id: project.id, workspaceId: project.workspaceId })
        .from(project)
        .where(isAnyUuid(project.id, ids)),
    targets: async (_client, rows) => rows.map((row) => target(row.id, row.workspaceId, { projectId: row.id })),
  },
  project_member: {
    load: (client, ids) =>
      client
        .select({ id: projectMember.id, projectId: projectMember.projectId })
        .from(projectMember)
        .where(isAnyUuid(projectMember.id, ids)),
    async targets(client, rows) {
      const projects = await projectsById(
        client,
        rows.map((row) => row.projectId),
      );
      return rows.map((row) => target(row.id, found(projects, row.projectId, 'project'), { projectId: row.projectId }));
    },
  },
  milestone: {
    load: (client, ids) =>
      client
        .select({ id: milestone.id, workspaceId: milestone.workspaceId, projectId: milestone.projectId })
        .from(milestone)
        .where(isAnyUuid(milestone.id, ids)),
    targets: async (_client, rows) => rows.map((row) => target(row.id, row.workspaceId, { projectId: row.projectId })),
  },
  project_update: {
    load: (client, ids) =>
      client
        .select({
          id: projectUpdate.id,
          workspaceId: projectUpdate.workspaceId,
          projectId: projectUpdate.projectId,
        })
        .from(projectUpdate)
        .where(isAnyUuid(projectUpdate.id, ids)),
    targets: async (_client, rows) => rows.map((row) => target(row.id, row.workspaceId, { projectId: row.projectId })),
  },
  initiative_project: {
    load: (client, ids) =>
      client
        .select({
          id: initiativeProject.id,
          workspaceId: initiativeProject.workspaceId,
          projectId: initiativeProject.projectId,
        })
        .from(initiativeProject)
        .where(isAnyUuid(initiativeProject.id, ids)),
    targets: async (_client, rows) => rows.map((row) => target(row.id, row.workspaceId, { projectId: row.projectId })),
  },
  initiative: {
    load: (client, ids) =>
      client
        .select({ id: initiative.id, workspaceId: initiative.workspaceId })
        .from(initiative)
        .where(isAnyUuid(initiative.id, ids)),
    targets: async (_client, rows) => rows.map((row) => target(row.id, row.workspaceId)),
  },
  initiative_update: {
    load: (client, ids) =>
      client
        .select({ id: initiativeUpdate.id, workspaceId: initiativeUpdate.workspaceId })
        .from(initiativeUpdate)
        .where(isAnyUuid(initiativeUpdate.id, ids)),
    targets: async (_client, rows) => rows.map((row) => target(row.id, row.workspaceId)),
  },
  project_update_comment: {
    load: (client, ids) =>
      client
        .select({
          id: projectUpdateComment.id,
          workspaceId: projectUpdateComment.workspaceId,
          projectId: projectUpdateComment.projectId,
        })
        .from(projectUpdateComment)
        .where(isAnyUuid(projectUpdateComment.id, ids)),
    targets: async (_client, rows) => rows.map((row) => target(row.id, row.workspaceId, { projectId: row.projectId })),
  },
  project_update_reaction: {
    load: (client, ids) =>
      client
        .select({
          id: projectUpdateReaction.id,
          workspaceId: projectUpdateReaction.workspaceId,
          projectId: projectUpdateReaction.projectId,
        })
        .from(projectUpdateReaction)
        .where(isAnyUuid(projectUpdateReaction.id, ids)),
    targets: async (_client, rows) => rows.map((row) => target(row.id, row.workspaceId, { projectId: row.projectId })),
  },
  issue: {
    load: (client, ids) =>
      client
        .select({ id: issue.id, projectId: issue.projectId, deletedAt: issue.deletedAt })
        .from(issue)
        .where(isAnyUuid(issue.id, ids)),
    async targets(client, rows) {
      const projects = await projectsById(
        client,
        rows.map((row) => row.projectId),
      );
      return rows.map((row) =>
        target(
          row.id,
          found(projects, row.projectId, 'project'),
          { projectId: row.projectId },
          row.deletedAt !== null && row.deletedAt !== undefined,
        ),
      );
    },
  },
  // Project, with a reference when the alias is from another project (an old ID from before a move).
  issue_alias: {
    load: (client, ids) =>
      client
        .select({ id: issueAlias.id, issueId: issueAlias.issueId, projectId: issueAlias.projectId })
        .from(issueAlias)
        .where(isAnyUuid(issueAlias.id, ids)),
    async targets(client, rows) {
      const issues = await issuesById(
        client,
        rows.map((row) => row.issueId),
      );
      return rows.map((row) => {
        const { workspaceId, projectId, deleted } = found(issues, row.issueId, 'issue');
        const refProjectId = row.projectId === projectId ? null : row.projectId;
        return target(row.id, workspaceId, { projectId, refProjectId }, deleted);
      });
    },
  },
  // Project, with a reference when the other issue is in another project: a relation reaches only people who can see
  // both. Both issues are read as they are now, so a move of either gives the row the scope of its new places.
  issue_relation: {
    load: (client, ids) =>
      client
        .select({ id: issueRelation.id, issueId: issueRelation.issueId, relatedIssueId: issueRelation.relatedIssueId })
        .from(issueRelation)
        .where(isAnyUuid(issueRelation.id, ids)),
    async targets(client, rows) {
      const issues = await issuesById(
        client,
        rows.flatMap((row) => [row.issueId, row.relatedIssueId]),
      );
      return rows.map((row) => {
        const { workspaceId, projectId, deleted } = found(issues, row.issueId, 'issue');
        const related = found(issues, row.relatedIssueId, 'issue');
        const refProjectId = related.projectId === projectId ? null : related.projectId;
        return target(row.id, workspaceId, { projectId, refProjectId }, deleted || related.deleted);
      });
    },
  },
  issue_label: underIssue((client, ids) =>
    client
      .select({ id: issueLabel.id, issueId: issueLabel.issueId })
      .from(issueLabel)
      .where(isAnyUuid(issueLabel.id, ids)),
  ),
  comment: underIssue((client, ids) =>
    client.select({ id: comment.id, issueId: comment.issueId }).from(comment).where(isAnyUuid(comment.id, ids)),
  ),
  issue_git_link: underIssue((client, ids) =>
    client
      .select({ id: issueGitLink.id, issueId: issueGitLink.issueId })
      .from(issueGitLink)
      .where(isAnyUuid(issueGitLink.id, ids)),
  ),
  issue_github: underIssue((client, ids) =>
    client
      .select({ id: issueGithub.id, issueId: issueGithub.issueId })
      .from(issueGithub)
      .where(isAnyUuid(issueGithub.id, ids)),
  ),
  git_settings: {
    load: (client, ids) =>
      client
        .select({ id: gitSettings.id, workspaceId: gitSettings.workspaceId })
        .from(gitSettings)
        .where(isAnyUuid(gitSettings.id, ids)),
    targets: async (_client, rows) => rows.map((row) => target(row.id, row.workspaceId)),
  },
  reaction: underIssue((client, ids) =>
    client.select({ id: reaction.id, issueId: reaction.issueId }).from(reaction).where(isAnyUuid(reaction.id, ids)),
  ),
  activity_event: underIssue((client, ids) =>
    client
      .select({ id: activityEvent.id, issueId: activityEvent.issueId })
      .from(activityEvent)
      .where(isAnyUuid(activityEvent.id, ids)),
  ),
  // Project, with a reference: always both, the issue's project and the project the reference names.
  activity_event_ref: {
    load: (client, ids) =>
      client
        .select({
          id: activityEventRef.id,
          activityEventId: activityEventRef.activityEventId,
          projectId: activityEventRef.projectId,
        })
        .from(activityEventRef)
        .where(isAnyUuid(activityEventRef.id, ids)),
    async targets(client, rows) {
      const events = await activityEventsById(
        client,
        rows.map((row) => row.activityEventId),
      );
      return rows.map((row) => {
        const { workspaceId, projectId, deleted } = found(events, row.activityEventId, 'activity event');
        return target(row.id, workspaceId, { projectId, refProjectId: row.projectId }, deleted);
      });
    },
  },

  // User scope: `user_id`; a marker also needs its issue's project.
  assignment_marker: {
    load: (client, ids) =>
      client
        .select({ id: assignmentMarker.id, issueId: assignmentMarker.issueId, userId: assignmentMarker.userId })
        .from(assignmentMarker)
        .where(isAnyUuid(assignmentMarker.id, ids)),
    async targets(client, rows) {
      const issues = await issuesById(
        client,
        rows.map((row) => row.issueId),
      );
      return rows.map((row) => {
        const { workspaceId, projectId, deleted } = found(issues, row.issueId, 'issue');
        return target(row.id, workspaceId, { projectId, userId: row.userId }, deleted);
      });
    },
  },
  saved_view: {
    // Personal: user scope, `user_id` only. The view's own project or team is not a scope column, so a view of a project
    // the person lost is still delivered and simply matches nothing (F19). Shared with a team (#444): team scope,
    // `team_id` of the team it is shared with, and `project_id` for a view of a project, so a team member who can't see
    // the project doesn't receive its id or the view's name. No `user_id`: the team's people receive it, the creator
    // among them while they are in the team.
    load: (client, ids) =>
      client
        .select({
          id: savedView.id,
          workspaceId: savedView.workspaceId,
          userId: savedView.userId,
          sharedWithTeamId: savedView.sharedWithTeamId,
          projectId: savedView.projectId,
        })
        .from(savedView)
        .where(isAnyUuid(savedView.id, ids)),
    targets: async (_client, rows) => rows.map((row) => savedViewTarget(row)),
  },
  dashboard: {
    load: (client, ids) =>
      client
        .select({
          id: dashboard.id,
          workspaceId: dashboard.workspaceId,
          userId: dashboard.userId,
          sharedWithTeamId: dashboard.sharedWithTeamId,
        })
        .from(dashboard)
        .where(isAnyUuid(dashboard.id, ids)),
    targets: async (_client, rows) => rows.map((row) => dashboardTarget(row)),
  },
  // User scope, like a marker: `user_id`, and the issue's project, so a person who can't see the issue (any more) is not
  // sent the row and a pull purges it (P8).
  notification: {
    load: (client, ids) =>
      client
        .select({ id: notification.id, issueId: notification.issueId, userId: notification.userId })
        .from(notification)
        .where(isAnyUuid(notification.id, ids)),
    targets: (client, rows) => underIssueOfUser(client, rows),
  },
  page_notification: {
    load: (client, ids) =>
      client
        .select({
          id: pageNotification.id,
          workspaceId: pageNotification.workspaceId,
          userId: pageNotification.userId,
          documentId: pageNotification.documentId,
        })
        .from(pageNotification)
        .where(isAnyUuid(pageNotification.id, ids)),
    targets: (client, rows) => underPageOfUser(client, rows),
  },
  page_subscription: {
    load: (client, ids) =>
      client
        .select({
          id: pageSubscription.id,
          workspaceId: pageSubscription.workspaceId,
          userId: pageSubscription.userId,
          documentId: pageSubscription.documentId,
        })
        .from(pageSubscription)
        .where(isAnyUuid(pageSubscription.id, ids)),
    targets: (client, rows) => underPageOfUser(client, rows),
  },
  issue_reminder: {
    load: (client, ids) =>
      client
        .select({ id: issueReminder.id, issueId: issueReminder.issueId, userId: issueReminder.userId })
        .from(issueReminder)
        .where(isAnyUuid(issueReminder.id, ids)),
    targets: (client, rows) => underIssueOfUser(client, rows),
  },
  issue_subscription: {
    load: (client, ids) =>
      client
        .select({ id: issueSubscription.id, issueId: issueSubscription.issueId, userId: issueSubscription.userId })
        .from(issueSubscription)
        .where(isAnyUuid(issueSubscription.id, ids)),
    targets: (client, rows) => underIssueOfUser(client, rows),
  },
  // User scope only, like a saved view: a setting names no issue.
  notification_preference: {
    load: (client, ids) =>
      client
        .select({
          id: notificationPreference.id,
          workspaceId: notificationPreference.workspaceId,
          userId: notificationPreference.userId,
        })
        .from(notificationPreference)
        .where(isAnyUuid(notificationPreference.id, ids)),
    targets: async (_client, rows) => rows.map((row) => target(row.id, row.workspaceId, { userId: row.userId })),
  },
  // User scope only, the same: the setting of a person names no project and no team.
  group_collapse: {
    load: (client, ids) =>
      client
        .select({ id: groupCollapse.id, workspaceId: groupCollapse.workspaceId, userId: groupCollapse.userId })
        .from(groupCollapse)
        .where(isAnyUuid(groupCollapse.id, ids)),
    targets: async (_client, rows) => rows.map((row) => target(row.id, row.workspaceId, { userId: row.userId })),
  },
  // The same: a favorite names its target by id only, so it needs no project (sync-protocol.md, decision 67).
  favorite: {
    load: (client, ids) =>
      client
        .select({ id: favorite.id, workspaceId: favorite.workspaceId, userId: favorite.userId })
        .from(favorite)
        .where(isAnyUuid(favorite.id, ids)),
    targets: async (_client, rows) => rows.map((row) => target(row.id, row.workspaceId, { userId: row.userId })),
  },
  // An issue template: who sees its project, else who sees its team, else the workspace.
  issue_template: {
    load: (client, ids) =>
      client
        .select({
          id: issueTemplate.id,
          workspaceId: issueTemplate.workspaceId,
          teamId: issueTemplate.teamId,
          projectId: issueTemplate.projectId,
        })
        .from(issueTemplate)
        .where(isAnyUuid(issueTemplate.id, ids)),
    targets: async (_client, rows) =>
      rows.map((row) =>
        target(row.id, row.workspaceId, row.projectId !== null ? { projectId: row.projectId } : { teamId: row.teamId }),
      ),
  },
  // A document template: who sees its team, else the workspace.
  document_template: {
    load: (client, ids) =>
      client
        .select({
          id: documentTemplate.id,
          workspaceId: documentTemplate.workspaceId,
          teamId: documentTemplate.teamId,
        })
        .from(documentTemplate)
        .where(isAnyUuid(documentTemplate.id, ids)),
    targets: async (_client, rows) => rows.map((row) => target(row.id, row.workspaceId, { teamId: row.teamId })),
  },
  // A document: who sees its project, else who sees its team, else the workspace. In the trash, in no copy.
  document: {
    load: (client, ids) =>
      client
        .select({
          id: document.id,
          workspaceId: document.workspaceId,
          teamId: document.teamId,
          projectId: document.projectId,
          deletedAt: document.deletedAt,
        })
        .from(document)
        .where(isAnyUuid(document.id, ids)),
    targets: async (_client, rows) =>
      rows.map((row) =>
        target(
          row.id,
          row.workspaceId,
          { teamId: row.teamId, projectId: row.projectId },
          (row.deletedAt ?? null) !== null,
        ),
      ),
  },
  document_comment: {
    load: (client, ids) =>
      client
        .select({
          id: documentComment.id,
          documentId: documentComment.documentId,
          deletedAt: documentComment.deletedAt,
        })
        .from(documentComment)
        .where(isAnyUuid(documentComment.id, ids)),
    async targets(client, rows) {
      const documents = rows.length
        ? await client
            .select({
              id: document.id,
              workspaceId: document.workspaceId,
              teamId: document.teamId,
              projectId: document.projectId,
              deletedAt: document.deletedAt,
            })
            .from(document)
            .where(isAnyUuid(document.id, unique(rows.map((row) => row.documentId))))
        : [];
      const places = new Map(documents.map((row) => [row.id, row]));
      return rows.map((row) => {
        const place = found(places, row.documentId, 'document');
        const gone = place.deletedAt !== null || (row.deletedAt ?? null) !== null;
        return target(row.id, place.workspaceId, { teamId: place.teamId, projectId: place.projectId }, gone);
      });
    },
  },
};

/**
 * The change rows an upsert of these rows gets **now**: their scope from their current columns and parents. Throws
 * when a row doesn't exist.
 */
export async function currentChangeTargets<E extends SyncEntity>(
  client: Client,
  entity: E,
  ids: readonly string[],
): Promise<ChangeTarget[]> {
  if (ids.length === 0) return [];
  const scope: EntityScope<E> = scopes[entity];
  const loaded = new Map((await scope.load(client, ids)).map((row) => [row.id, row]));
  return checked(
    entity,
    await scope.targets(
      client,
      unique(ids).map((id) => found(loaded, id, entity)),
    ),
  );
}

/**
 * The change rows for rows given by the caller, such as a deleted row from `delete … returning()`. The row's own
 * columns are taken as given; its parents are read from the database.
 */
export function changeTargetsOfRows<E extends SyncEntity>(
  client: Client,
  entity: E,
  rows: readonly ScopeRows[E][],
): Promise<ChangeTarget[]> {
  if (rows.length === 0) return Promise.resolve([]);
  const scope: EntityScope<E> = scopes[entity];
  return scope.targets(client, rows).then((targets) => checked(entity, targets));
}

// The same rules as SQL, for the pull: its snapshot selects every row whose scope passes, and its consistency check
// compares a change with the scope of the current row. One function for both (sync-protocol.md, step 8). The change
// writer's rules above are the source; `change-scope.spec.ts` checks that both give every row the same scope.

/**
 * The columns of a scope query: the row's id, the workspace of its change, its scope columns, and `gone` for a row of
 * an issue in the trash, which no pull gets.
 */
const scopeColumns = (
  id: SQLWrapper,
  workspaceId: SQLWrapper,
  scope: {
    projectId?: SQLWrapper;
    refProjectId?: SQLWrapper;
    teamId?: SQLWrapper;
    userId?: SQLWrapper;
    gone?: SQLWrapper;
  } = {},
  also?: SQL,
) => sql`select ${also ? sql`${also}, ` : sql``}${id} as id, ${workspaceId} as workspace_id,
  ${scope.projectId ?? sql`null::uuid`} as project_id, ${scope.refProjectId ?? sql`null::uuid`} as ref_project_id,
  ${scope.teamId ?? sql`null::uuid`} as team_id, ${scope.userId ?? sql`null::uuid`} as user_id,
  ${scope.gone ?? sql`false`} as gone`;

/** A table under an issue, with the issue's current project: `from <table> join issue join project`. */
const fromUnderIssue = (table: PgTable, issueId: SQLWrapper) =>
  sql`from ${table} join ${issue} on ${issue.id} = ${issueId} join ${project} on ${project.id} = ${issue.projectId}`;

/** The issue a relation points at, aliased because the relation's own issue is joined as `issue`. */
const RELATED = 'related_issue';
const relatedIssue = alias(issue, RELATED);

const scopeQueries: { [E in SyncEntity]: (also?: SQL) => SQL } = {
  workspace: () => sql`${scopeColumns(workspace.id, workspace.id)} from ${workspace}`,
  // One entry per workspace the person is or was a member of.
  user: () =>
    sql`${scopeColumns(user.id, workspaceMember.workspaceId)} from ${user} join ${workspaceMember} on ${workspaceMember.userId} = ${user.id}`,
  workspace_member: () => sql`${scopeColumns(workspaceMember.id, workspaceMember.workspaceId)} from ${workspaceMember}`,
  label: () => sql`${scopeColumns(label.id, label.workspaceId)} from ${label}`,
  team: () => sql`${scopeColumns(team.id, team.workspaceId, { teamId: team.id })} from ${team}`,
  team_member: () =>
    sql`${scopeColumns(teamMember.id, team.workspaceId, { teamId: teamMember.teamId })} from ${teamMember} join ${team} on ${team.id} = ${teamMember.teamId}`,
  team_status: () =>
    sql`${scopeColumns(teamStatus.id, teamStatus.workspaceId, { teamId: teamStatus.teamId })} from ${teamStatus}`,
  cycle: () => sql`${scopeColumns(cycle.id, cycle.workspaceId, { teamId: cycle.teamId })} from ${cycle}`,
  project: () => sql`${scopeColumns(project.id, project.workspaceId, { projectId: project.id })} from ${project}`,
  project_member: () =>
    sql`${scopeColumns(projectMember.id, project.workspaceId, { projectId: projectMember.projectId })} from ${projectMember} join ${project} on ${project.id} = ${projectMember.projectId}`,
  milestone: () =>
    sql`${scopeColumns(milestone.id, milestone.workspaceId, { projectId: milestone.projectId })} from ${milestone}`,
  project_update: () =>
    sql`${scopeColumns(projectUpdate.id, projectUpdate.workspaceId, { projectId: projectUpdate.projectId })} from ${projectUpdate}`,
  initiative: () => sql`${scopeColumns(initiative.id, initiative.workspaceId)} from ${initiative}`,
  initiative_project: () =>
    sql`${scopeColumns(initiativeProject.id, initiativeProject.workspaceId, { projectId: initiativeProject.projectId })} from ${initiativeProject}`,
  initiative_update: () =>
    sql`${scopeColumns(initiativeUpdate.id, initiativeUpdate.workspaceId)} from ${initiativeUpdate}`,
  project_update_comment: () =>
    sql`${scopeColumns(projectUpdateComment.id, projectUpdateComment.workspaceId, { projectId: projectUpdateComment.projectId })} from ${projectUpdateComment}`,
  project_update_reaction: () =>
    sql`${scopeColumns(projectUpdateReaction.id, projectUpdateReaction.workspaceId, { projectId: projectUpdateReaction.projectId })} from ${projectUpdateReaction}`,
  issue: (also) =>
    sql`${scopeColumns(issue.id, project.workspaceId, { projectId: issue.projectId, gone: inTrash }, also)} from ${issue} join ${project} on ${project.id} = ${issue.projectId}`,
  issue_alias: (also) =>
    sql`${scopeColumns(
      issueAlias.id,
      project.workspaceId,
      {
        projectId: issue.projectId,
        refProjectId: sql`nullif(${issueAlias.projectId}, ${issue.projectId})`,
        gone: inTrash,
      },
      also,
    )} ${fromUnderIssue(issueAlias, issueAlias.issueId)}`,
  issue_label: (also) =>
    sql`${scopeColumns(issueLabel.id, project.workspaceId, { projectId: issue.projectId, gone: inTrash }, also)} ${fromUnderIssue(issueLabel, issueLabel.issueId)}`,
  issue_relation: (also) =>
    sql`${scopeColumns(
      issueRelation.id,
      project.workspaceId,
      {
        projectId: issue.projectId,
        refProjectId: sql`nullif(${relatedIssue.projectId}, ${issue.projectId})`,
        gone: sql`(${issue.deletedAt} is not null or ${relatedIssue.deletedAt} is not null)`,
      },
      also,
    )} ${fromUnderIssue(issueRelation, issueRelation.issueId)} join ${issue} as ${sql.identifier(RELATED)} on ${relatedIssue.id} = ${issueRelation.relatedIssueId}`,
  comment: (also) =>
    sql`${scopeColumns(comment.id, project.workspaceId, { projectId: issue.projectId, gone: inTrash }, also)} ${fromUnderIssue(comment, comment.issueId)}`,
  reaction: (also) =>
    sql`${scopeColumns(reaction.id, project.workspaceId, { projectId: issue.projectId, gone: inTrash }, also)} ${fromUnderIssue(reaction, reaction.issueId)}`,
  activity_event: (also) =>
    sql`${scopeColumns(activityEvent.id, project.workspaceId, { projectId: issue.projectId, gone: inTrash }, also)} ${fromUnderIssue(activityEvent, activityEvent.issueId)}`,
  activity_event_ref: (also) =>
    sql`${scopeColumns(
      activityEventRef.id,
      project.workspaceId,
      {
        projectId: issue.projectId,
        refProjectId: activityEventRef.projectId,
        gone: inTrash,
      },
      also,
    )} from ${activityEventRef} join ${activityEvent} on ${activityEvent.id} = ${activityEventRef.activityEventId} join ${issue} on ${issue.id} = ${activityEvent.issueId} join ${project} on ${project.id} = ${issue.projectId}`,
  assignment_marker: () =>
    sql`${scopeColumns(assignmentMarker.id, project.workspaceId, {
      projectId: issue.projectId,
      userId: assignmentMarker.userId,
      gone: inTrash,
    })} ${fromUnderIssue(assignmentMarker, assignmentMarker.issueId)}`,
  // The same rule as `dashboardTarget`.
  dashboard: () =>
    sql`${scopeColumns(dashboard.id, dashboard.workspaceId, {
      teamId: dashboard.sharedWithTeamId,
      userId: sql`case when ${dashboard.sharedWithTeamId} is null then ${dashboard.userId} else null end`,
    })} from ${dashboard}`,
  // The same rule as `savedViewTarget`: the person's own while personal, the team's (and the project's) while shared.
  saved_view: () =>
    sql`${scopeColumns(savedView.id, savedView.workspaceId, {
      projectId: sql`case when ${savedView.sharedWithTeamId} is null then null else ${savedView.projectId} end`,
      teamId: savedView.sharedWithTeamId,
      userId: sql`case when ${savedView.sharedWithTeamId} is null then ${savedView.userId} else null end`,
    })} from ${savedView}`,
  notification: () =>
    sql`${scopeColumns(notification.id, project.workspaceId, {
      projectId: issue.projectId,
      userId: notification.userId,
      gone: inTrash,
    })} ${fromUnderIssue(notification, notification.issueId)}`,
  page_notification: () =>
    sql`${scopeColumns(pageNotification.id, pageNotification.workspaceId, {
      projectId: document.projectId,
      teamId: document.teamId,
      userId: pageNotification.userId,
      gone: sql`${document.deletedAt} is not null`,
    })} from ${pageNotification} left join ${document} on ${document.id} = ${pageNotification.documentId}`,
  page_subscription: () =>
    sql`${scopeColumns(pageSubscription.id, pageSubscription.workspaceId, {
      projectId: document.projectId,
      teamId: document.teamId,
      userId: pageSubscription.userId,
      gone: sql`${document.deletedAt} is not null`,
    })} from ${pageSubscription} left join ${document} on ${document.id} = ${pageSubscription.documentId}`,
  issue_reminder: () =>
    sql`${scopeColumns(issueReminder.id, project.workspaceId, {
      projectId: issue.projectId,
      userId: issueReminder.userId,
      gone: inTrash,
    })} ${fromUnderIssue(issueReminder, issueReminder.issueId)}`,
  issue_subscription: () =>
    sql`${scopeColumns(issueSubscription.id, project.workspaceId, {
      projectId: issue.projectId,
      userId: issueSubscription.userId,
      gone: inTrash,
    })} ${fromUnderIssue(issueSubscription, issueSubscription.issueId)}`,
  notification_preference: () =>
    sql`${scopeColumns(notificationPreference.id, notificationPreference.workspaceId, { userId: notificationPreference.userId })} from ${notificationPreference}`,
  group_collapse: () =>
    sql`${scopeColumns(groupCollapse.id, groupCollapse.workspaceId, { userId: groupCollapse.userId })} from ${groupCollapse}`,
  favorite: () => sql`${scopeColumns(favorite.id, favorite.workspaceId, { userId: favorite.userId })} from ${favorite}`,
  issue_git_link: (also) =>
    sql`${scopeColumns(issueGitLink.id, project.workspaceId, { projectId: issue.projectId, gone: inTrash }, also)} ${fromUnderIssue(issueGitLink, issueGitLink.issueId)}`,
  issue_github: (also) =>
    sql`${scopeColumns(issueGithub.id, project.workspaceId, { projectId: issue.projectId, gone: inTrash }, also)} ${fromUnderIssue(issueGithub, issueGithub.issueId)}`,
  git_settings: () => sql`${scopeColumns(gitSettings.id, gitSettings.workspaceId)} from ${gitSettings}`,
  issue_template: () =>
    sql`${scopeColumns(issueTemplate.id, issueTemplate.workspaceId, {
      projectId: issueTemplate.projectId,
      teamId: sql`case when ${issueTemplate.projectId} is null then ${issueTemplate.teamId} end`,
    })} from ${issueTemplate}`,
  document_template: () =>
    sql`${scopeColumns(documentTemplate.id, documentTemplate.workspaceId, { teamId: documentTemplate.teamId })} from ${documentTemplate}`,
  document: (also) =>
    sql`${scopeColumns(
      document.id,
      document.workspaceId,
      { projectId: document.projectId, teamId: document.teamId, gone: sql`${document.deletedAt} is not null` },
      also,
    )} from ${document}`,
  document_comment: (also) =>
    sql`${scopeColumns(
      documentComment.id,
      documentComment.workspaceId,
      {
        projectId: document.projectId,
        teamId: document.teamId,
        gone: sql`(${document.deletedAt} is not null or ${documentComment.deletedAt} is not null)`,
      },
      also,
    )} from ${documentComment} join ${document} on ${document.id} = ${documentComment.documentId}`,
};

/**
 * The scope of every current row of `entity`, as a subquery with the columns `id`, `workspace_id`, `project_id`,
 * `ref_project_id`, `team_id`, `user_id` and `gone`: the change an upsert of the row would get now. A `user` has one entry per
 * workspace it is or was a member of.
 */
export function scopeQuery(entity: SyncEntity): SQL {
  return scopeQueries[entity]();
}

/**
 * `scopeQuery` with `columns` selected too, from the same joins: a snapshot reads the rows with their scopes. Only the
 * entities that grow with a workspace have it; the others throw.
 */
export function scopeQueryWith(entity: SyncEntity, columns: SQL): SQL {
  if (scopeQueries[entity].length === 0) throw new Error(`Sync: ${entity} has no scope query with columns`);
  return scopeQueries[entity](columns);
}

/** `scopeQuery` of several entities as one, with the entity's name in the column `entity`. */
export function scopeQueryOfAll(entities: readonly SyncEntity[]): SQL {
  return sql.join(
    // The names are the constants of the shared list, so they are written into the text, not bound.
    entities.map(
      (entity) =>
        sql`select ${sql.raw(`'${entity}'`)} as entity, of_entity.* from (${scopeQuery(entity)}) as of_entity`,
    ),
    sql` union all `,
  );
}

/**
 * The scope an upsert of each existing row would get **now**, in `workspaceId` (a `user` is fanned out to several
 * workspaces; this is its entry for that one). An id without a row, or without an entry in that workspace, is not in
 * the map. The pull's consistency check (sync-protocol.md, "What the server does on pull", step 7).
 */
export async function currentScopesIn(
  client: Client,
  entity: SyncEntity,
  workspaceId: string,
  ids: readonly string[],
): Promise<Map<string, ChangeScope>> {
  const scopesOf = await currentScopesOfAll(client, [entity], workspaceId, ids);
  return scopesOf.get(entity) ?? new Map();
}

/**
 * `currentScopesIn` for several entities in one statement. `ids` is one list for all of them: each entity finds its own
 * rows in it.
 */
export async function currentScopesOfAll(
  client: Client,
  entities: readonly SyncEntity[],
  workspaceId: string,
  ids: readonly string[],
): Promise<Map<SyncEntity, Map<string, ChangeScope>>> {
  const result = new Map<SyncEntity, Map<string, ChangeScope>>();
  if (ids.length === 0 || entities.length === 0) return result;
  const { rows } = await client.execute<{
    entity: SyncEntity;
    id: string;
    project_id: string | null;
    ref_project_id: string | null;
    team_id: string | null;
    user_id: string | null;
  }>(sql`select entity, id, project_id, ref_project_id, team_id, user_id from (${scopeQueryOfAll(entities)}) as scope
    where workspace_id = ${workspaceId} and not gone and ${isAnyUuid(sql`id`, ids)}`);
  for (const row of rows) {
    let scopesOfEntity = result.get(row.entity);
    if (!scopesOfEntity) {
      scopesOfEntity = new Map();
      result.set(row.entity, scopesOfEntity);
    }
    scopesOfEntity.set(row.id, {
      projectId: row.project_id,
      refProjectId: row.ref_project_id,
      teamId: row.team_id,
      userId: row.user_id,
    });
  }
  return result;
}
