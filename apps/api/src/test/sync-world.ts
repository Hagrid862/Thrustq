import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import {
  type PullRequest,
  type PullResponse,
  type SyncEntity,
  type SyncRow,
  syncEntities,
  syncRowSchemas,
} from '@thrustq/shared';
import { eq, isNotNull, or } from 'drizzle-orm';
import type { Db } from '../database/database.js';
import { document, documentComment, issue, project, workspaceCounter } from '../database/schema.js';
import { CLIENT_KEYS, syncTableOf } from '../sync/sync-rows.js';

// What the property-based sync tests (`sync-properties.spec.ts`) compare the server against: the whole database read
// into memory, an oracle of what each person may see written from the permission rule of data-model.md (not from the
// SQL views the server uses), a model of the client's local copy, and one checker per invariant of ADR 0002, Testing.
// Every checker returns a list of plain sentences; an empty list means the invariant holds.

export type ChangesResponse = Extract<PullResponse, { type: 'changes' }>;
type Row = Record<string, unknown>;

/** Every synced row of the database in wire form, plus the two counters that are not on the wire. */
export interface World {
  readonly rows: { readonly [E in SyncEntity]: SyncRow<E>[] };
  /** `project.next_issue_number` by project: not on the wire, but the numbering invariant needs it. */
  readonly nextIssueNumber: ReadonlyMap<string, number>;
  /** `workspace_counter.last_seq` of the workspace under test. */
  readonly lastSeq: number;
  /** The issues in the trash. `issue.deleted_at` is not on the wire: nobody holds a deleted issue or a row under it. */
  readonly deletedIssueIds: ReadonlySet<string>;
  /** The documents in the trash, their comments and the deleted comments: nobody holds one. Not on the wire. */
  readonly goneDocumentRowIds: ReadonlySet<string>;
}

const toCamel = (key: string) => key.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase());

/** A table row as the wire has it: the keys of the entity's shared row schema, timestamps as RFC 3339 strings. */
function toWireRow(entity: SyncEntity, row: Row): Row {
  return Object.fromEntries(
    Object.keys(syncRowSchemas[entity].shape)
      .filter((key) => !CLIENT_KEYS[entity]?.includes(key))
      .map((key) => {
        const value = row[toCamel(key)];
        if (value === undefined) throw new Error(`${entity} has no column for ${key}`);
        return [key, value instanceof Date ? value.toISOString() : value];
      }),
  );
}

export async function readWorld(db: Db, workspaceId: string): Promise<World> {
  const rows = Object.fromEntries(
    await Promise.all(
      syncEntities.map(async (entity) => {
        const found = (await db.select().from(syncTableOf(entity))) as Row[];
        return [entity, found.map((row) => toWireRow(entity, row))] as const;
      }),
    ),
  ) as unknown as World['rows'];
  const [counter] = await db.select().from(workspaceCounter).where(eq(workspaceCounter.workspaceId, workspaceId));
  const projects = await db.select({ id: project.id, next: project.nextIssueNumber }).from(project);
  const deleted = await db.select({ id: issue.id }).from(issue).where(isNotNull(issue.deletedAt));
  const trashed = await db.select({ id: document.id }).from(document).where(isNotNull(document.deletedAt));
  const comments = await db
    .select({ id: documentComment.id })
    .from(documentComment)
    .innerJoin(document, eq(document.id, documentComment.documentId))
    .where(or(isNotNull(document.deletedAt), isNotNull(documentComment.deletedAt)));
  return {
    rows,
    goneDocumentRowIds: new Set([...trashed, ...comments].map((row) => row.id)),
    nextIssueNumber: new Map(projects.map((row) => [row.id, row.next])),
    lastSeq: counter?.lastSeq ?? 0,
    deletedIssueIds: new Set(deleted.map((row) => row.id)),
  };
}

const byId = <T extends { id: string }>(rows: readonly T[]) => new Map(rows.map((row) => [row.id, row]));

/** Every row, sorted, plus (by default) the counters: equal strings mean equal databases. */
export function fingerprint(world: World, withCounters = true): string {
  const hash = createHash('sha1');
  for (const entity of syncEntities) {
    const sorted = [...world.rows[entity]].sort((a, b) => (a.id < b.id ? -1 : 1));
    hash.update(`${entity}:${JSON.stringify(sorted)};`);
  }
  hash.update(JSON.stringify([...world.deletedIssueIds].sort()));
  hash.update(JSON.stringify([...world.goneDocumentRowIds].sort()));
  if (withCounters) {
    hash.update(JSON.stringify([...world.nextIssueNumber].sort()));
    hash.update(String(world.lastSeq));
  }
  return hash.digest('hex');
}

// --- The permission rule, from the base rows (data-model.md, "The permission rule") ---

export function currentMembership(world: World, workspaceId: string, userId: string) {
  return world.rows.workspace_member.find(
    (member) => member.workspace_id === workspaceId && member.user_id === userId && member.removed_at === null,
  );
}

/** The public teams a person sees without being in them: none for a guest (docs/architecture/permissions.md). */
function openTeamIds(world: World, workspaceId: string, role: string): Set<string> {
  if (role === 'guest') return new Set();
  return new Set(
    world.rows.team.filter((row) => row.workspace_id === workspaceId && row.access === 'public').map((row) => row.id),
  );
}

/**
 * The projects `userId` can see: owners all of them; others the public projects of their teams and the private ones they
 * are in, and, unless they are a guest, the public projects of public teams.
 */
export function visibleProjectIds(world: World, workspaceId: string, userId: string): Set<string> {
  const member = currentMembership(world, workspaceId, userId);
  if (!member) return new Set();
  const projects = world.rows.project.filter((row) => row.workspace_id === workspaceId);
  if (member.role === 'owner') return new Set(projects.map((row) => row.id));
  const teams = new Set(world.rows.team_member.filter((row) => row.user_id === userId).map((row) => row.team_id));
  const inProjects = new Set(
    world.rows.project_member.filter((row) => row.user_id === userId).map((row) => row.project_id),
  );
  const open = openTeamIds(world, workspaceId, member.role);
  return new Set(
    projects
      .filter(
        (row) =>
          (teams.has(row.team_id) && (row.access === 'public' || inProjects.has(row.id))) ||
          (open.has(row.team_id) && row.access === 'public'),
      )
      .map((row) => row.id),
  );
}

/** The teams `userId` can see: owners all of them, others their own and, unless a guest, the public ones. */
export function visibleTeamIds(world: World, workspaceId: string, userId: string): Set<string> {
  const member = currentMembership(world, workspaceId, userId);
  if (!member) return new Set();
  const teams = world.rows.team.filter((row) => row.workspace_id === workspaceId);
  if (member.role === 'owner') return new Set(teams.map((row) => row.id));
  const own = new Set(world.rows.team_member.filter((row) => row.user_id === userId).map((row) => row.team_id));
  const open = openTeamIds(world, workspaceId, member.role);
  return new Set(teams.filter((row) => own.has(row.id) || open.has(row.id)).map((row) => row.id));
}

/**
 * The people whose `user` and `workspace_member` rows `userId` may hold: null for everyone. A guest knows themself and
 * the current members who can see a team the guest is in.
 */
export function knownPeople(world: World, workspaceId: string, userId: string): Set<string> | null {
  if (currentMembership(world, workspaceId, userId)?.role !== 'guest') return null;
  const own = world.rows.team_member.filter((row) => row.user_id === userId).map((row) => row.team_id);
  const people = world.rows.workspace_member
    .filter((row) => row.workspace_id === workspaceId)
    .map((row) => row.user_id)
    .filter((other) => {
      const seen = visibleTeamIds(world, workspaceId, other);
      return own.some((teamId) => seen.has(teamId));
    });
  return new Set([userId, ...people]);
}

// --- The local copy ---

export type CopyRows = Map<SyncEntity, Map<string, Row>>;

const emptyRows = (): CopyRows => new Map(syncEntities.map((entity) => [entity, new Map()]));

/** "Server state ∩ visible": the rows `userId` must hold after a pull, from the permission rule and the scopes of the data model. */
export function expectedCopy(world: World, workspaceId: string, userId: string): CopyRows {
  const out = emptyRows();
  const add = (entity: SyncEntity, rows: readonly { id: string }[]) => {
    const target = out.get(entity);
    for (const row of rows) target?.set(row.id, row as Row);
  };
  if (!currentMembership(world, workspaceId, userId)) return out;
  const { rows } = world;
  const projects = visibleProjectIds(world, workspaceId, userId);
  const teams = visibleTeamIds(world, workspaceId, userId);
  const known = knownPeople(world, workspaceId, userId);
  const members = new Set(
    rows.workspace_member
      .filter((row) => row.workspace_id === workspaceId && (known === null || known.has(row.user_id)))
      .map((row) => row.user_id),
  );

  add(
    'workspace',
    rows.workspace.filter((row) => row.id === workspaceId),
  );
  add(
    'user',
    rows.user.filter((row) => members.has(row.id)),
  );
  add(
    'workspace_member',
    rows.workspace_member.filter((row) => row.workspace_id === workspaceId && members.has(row.user_id)),
  );
  add(
    'label',
    rows.label.filter((row) => row.workspace_id === workspaceId),
  );
  add(
    'team',
    rows.team.filter((row) => teams.has(row.id)),
  );
  add(
    'team_member',
    rows.team_member.filter((row) => teams.has(row.team_id)),
  );
  add(
    'team_status',
    rows.team_status.filter((row) => teams.has(row.team_id)),
  );
  add(
    'cycle',
    rows.cycle.filter((row) => teams.has(row.team_id)),
  );
  add(
    'project',
    rows.project.filter((row) => projects.has(row.id)),
  );
  add(
    'project_member',
    rows.project_member.filter((row) => projects.has(row.project_id)),
  );
  add(
    'milestone',
    rows.milestone.filter((row) => projects.has(row.project_id)),
  );
  add(
    'project_update',
    rows.project_update.filter((row) => projects.has(row.project_id)),
  );
  // Only the links to projects the person can see (#709), and a guest holds nothing of initiatives (#715).
  const guest = currentMembership(world, workspaceId, userId)?.role === 'guest';
  add('initiative', guest ? [] : rows.initiative.filter((row) => row.workspace_id === workspaceId));
  add('initiative_project', guest ? [] : rows.initiative_project.filter((row) => projects.has(row.project_id)));
  add('initiative_update', guest ? [] : rows.initiative_update.filter((row) => row.workspace_id === workspaceId));
  add(
    'project_update_comment',
    rows.project_update_comment.filter((row) => projects.has(row.project_id)),
  );
  add(
    'project_update_reaction',
    rows.project_update_reaction.filter((row) => projects.has(row.project_id)),
  );
  const issues = byId(rows.issue.filter((row) => projects.has(row.project_id) && !world.deletedIssueIds.has(row.id)));
  add('issue', [...issues.values()]);
  add(
    'issue_alias',
    rows.issue_alias.filter((row) => {
      const issue = issues.get(row.issue_id);
      return issue !== undefined && (row.project_id === issue.project_id || projects.has(row.project_id));
    }),
  );
  add(
    'issue_label',
    rows.issue_label.filter((row) => issues.has(row.issue_id)),
  );
  // A relation is received only by people who can see both of its issues.
  add(
    'issue_relation',
    rows.issue_relation.filter((row) => issues.has(row.issue_id) && issues.has(row.related_issue_id)),
  );
  add(
    'comment',
    rows.comment.filter((row) => issues.has(row.issue_id)),
  );
  add(
    'reaction',
    rows.reaction.filter((row) => issues.has(row.issue_id)),
  );
  const events = byId(rows.activity_event.filter((row) => issues.has(row.issue_id)));
  add('activity_event', [...events.values()]);
  add(
    'activity_event_ref',
    rows.activity_event_ref.filter((row) => events.has(row.activity_event_id) && projects.has(row.project_id)),
  );
  add(
    'assignment_marker',
    rows.assignment_marker.filter((row) => row.user_id === userId && issues.has(row.issue_id)),
  );
  // A saved view (P5): the person's own while it is personal; shared with a team, everybody who sees the team, and the
  // project of a view of one.
  add(
    'saved_view',
    rows.saved_view.filter(
      (row) =>
        row.workspace_id === workspaceId &&
        (row.shared_with_team_id === null
          ? row.user_id === userId
          : teams.has(row.shared_with_team_id) && (row.project_id === null || projects.has(row.project_id))),
    ),
  );
  // A dashboard (#777): the person's own while it is personal; shared with a team, everybody who sees the team.
  add(
    'dashboard',
    rows.dashboard.filter(
      (row) =>
        row.workspace_id === workspaceId &&
        (row.shared_with_team_id === null ? row.user_id === userId : teams.has(row.shared_with_team_id)),
    ),
  );
  // Notifications (P7, P8): the person's own, and only while they can see the issue.
  add(
    'notification',
    rows.notification.filter((row) => row.user_id === userId && issues.has(row.issue_id as string)),
  );
  add(
    'issue_subscription',
    rows.issue_subscription.filter((row) => row.user_id === userId && issues.has(row.issue_id)),
  );
  add(
    'issue_reminder',
    rows.issue_reminder.filter((row) => row.user_id === userId && issues.has(row.issue_id)),
  );
  add(
    'notification_preference',
    rows.notification_preference.filter((row) => row.user_id === userId && row.workspace_id === workspaceId),
  );
  add(
    'group_collapse',
    rows.group_collapse.filter((row) => row.user_id === userId && row.workspace_id === workspaceId),
  );
  add(
    'favorite',
    rows.favorite.filter((row) => row.user_id === userId && row.workspace_id === workspaceId),
  );
  // Documents (#710): who sees its project, else its team, else every member who is not a guest.
  const documents = rows.document.filter(
    (row) =>
      row.workspace_id === workspaceId &&
      !world.goneDocumentRowIds.has(row.id) &&
      (row.project_id !== null
        ? projects.has(row.project_id)
        : row.team_id === null
          ? known === null
          : teams.has(row.team_id)),
  );
  add('document', documents);
  const documentIds = new Set(documents.map((row) => row.id));
  // Initiative and document notifications and subscriptions: the person's own. An initiative's are never a guest's.
  const ownPage = (row: { workspace_id: string; user_id: string; document_id: string | null }) =>
    row.workspace_id === workspaceId &&
    row.user_id === userId &&
    (row.document_id === null ? known === null : documentIds.has(row.document_id));
  add('page_notification', rows.page_notification.filter(ownPage));
  add('page_subscription', rows.page_subscription.filter(ownPage));
  add(
    'document_comment',
    rows.document_comment.filter((row) => documentIds.has(row.document_id) && !world.goneDocumentRowIds.has(row.id)),
  );
  // Document templates (#810): who sees its team, else every member who is not a guest.
  add(
    'document_template',
    rows.document_template.filter(
      (row) => row.workspace_id === workspaceId && (row.team_id === null ? known === null : teams.has(row.team_id)),
    ),
  );
  // Issue templates (#703): who sees the project it names, else its team, else every member who is not a guest.
  add(
    'issue_template',
    rows.issue_template.filter(
      (row) =>
        row.workspace_id === workspaceId &&
        (row.project_id !== null
          ? projects.has(row.project_id)
          : row.team_id === null
            ? known === null
            : teams.has(row.team_id)),
    ),
  );
  add(
    'issue_git_link',
    rows.issue_git_link.filter((row) => issues.has(row.issue_id)),
  );
  add(
    'issue_github',
    rows.issue_github.filter((row) => issues.has(row.issue_id)),
  );
  add(
    'git_settings',
    rows.git_settings.filter((row) => row.workspace_id === workspaceId),
  );
  return out;
}

/** The client's side of a pull (sync-protocol.md, "What the client does with a pull"): the confirmed copy, cursor and held sets. */
export class LocalCopy {
  cursor: string | null = null;
  held = { teams: new Set<string>(), projects: new Set<string>() };
  rows: CopyRows = emptyRows();

  /** `strays`: ids the device holds by mistake (a project that never existed, one of another workspace). */
  request(
    workspaceId: string,
    strays: { teams: string[]; projects: string[] } = { teams: [], projects: [] },
  ): PullRequest {
    const held = (own: ReadonlySet<string>, extra: readonly string[]) => [
      ...new Set([...own, ...(this.cursor === null ? [] : extra)]),
    ];
    return {
      protocol_version: 1,
      workspace_id: workspaceId,
      cursor: this.cursor,
      held: { teams: held(this.held.teams, strays.teams), projects: held(this.held.projects, strays.projects) },
    };
  }

  /** Deletes everything: a `reset`, or a person who is no longer in the workspace. */
  clear(): void {
    this.cursor = null;
    this.held = { teams: new Set(), projects: new Set() };
    this.rows = emptyRows();
  }

  apply(response: ChangesResponse): void {
    this.purge(response.purge);
    for (const change of response.changes) {
      if (change.op === 'upsert') this.table(change.entity).set(change.id, change.row as Row);
      else this.delete(change.entity, change.id);
    }
    this.cursor = response.cursor;
    const held = (current: Set<string>, purged: readonly string[], added: readonly string[]) =>
      new Set([...[...current].filter((id) => !purged.includes(id)), ...added]);
    this.held = {
      teams: held(this.held.teams, response.purge.teams, response.bootstrap.teams),
      projects: held(this.held.projects, response.purge.projects, response.bootstrap.projects),
    };
  }

  private table(entity: SyncEntity): Map<string, Row> {
    const table = this.rows.get(entity);
    if (!table) throw new Error(`no table for ${entity}`);
    return table;
  }

  private purge(purge: ChangesResponse['purge']): void {
    const projects = new Set(purge.projects);
    const teams = new Set(purge.teams);
    const issues = [...this.table('issue').values()].filter((row) => projects.has(row.project_id as string));
    for (const row of issues) this.delete('issue', row.id as string);
    this.removeWhere('project', (row) => projects.has(row.id as string));
    this.removeWhere('project_member', (row) => projects.has(row.project_id as string));
    this.removeWhere('milestone', (row) => projects.has(row.project_id as string));
    this.removeWhere('project_update', (row) => projects.has(row.project_id as string));
    this.removeWhere('initiative_project', (row) => projects.has(row.project_id as string));
    this.removeWhere('project_update_comment', (row) => projects.has(row.project_id as string));
    this.removeWhere('project_update_reaction', (row) => projects.has(row.project_id as string));
    // The references: every alias and every Activity reference that names a purged project, wherever its issue is.
    this.removeWhere('activity_event_ref', (row) => projects.has(row.project_id as string));
    this.removeWhere('issue_alias', (row) => projects.has(row.project_id as string));
    this.removeWhere('team', (row) => teams.has(row.id as string));
    this.removeWhere('team_member', (row) => teams.has(row.team_id as string));
    this.removeWhere('team_status', (row) => teams.has(row.team_id as string));
    this.removeWhere('cycle', (row) => teams.has(row.team_id as string));
    // A shared view comes with its team, and its project: losing either loses it, as in the web client (#444).
    this.removeWhere(
      'saved_view',
      (row) =>
        row.shared_with_team_id !== null &&
        (teams.has(row.shared_with_team_id as string) || projects.has(row.project_id as string)),
    );
    this.removeWhere('dashboard', (row) => teams.has(row.shared_with_team_id as string));
    // A template goes with the project it names, else with its team (#703).
    this.removeWhere(
      'issue_template',
      (row) => projects.has(row.project_id as string) || teams.has(row.team_id as string),
    );
    this.removeWhere('document_template', (row) => teams.has(row.team_id as string));
    // A document goes with its place, and its comments with it.
    const documents = new Set(
      [...this.table('document').values()]
        .filter((row) => projects.has(row.project_id as string) || teams.has(row.team_id as string))
        .map((row) => row.id as string),
    );
    this.removeWhere('document', (row) => documents.has(row.id as string));
    this.removeWhere('document_comment', (row) => documents.has(row.document_id as string));
    this.removeWhere('page_notification', (row) => documents.has(row.document_id as string));
    this.removeWhere('page_subscription', (row) => documents.has(row.document_id as string));
  }

  private removeWhere(entity: SyncEntity, test: (row: Row) => boolean): void {
    const table = this.table(entity);
    for (const [id, row] of table) if (test(row)) table.delete(id);
  }

  /** A `delete` of an issue takes every row under it along. */
  private delete(entity: SyncEntity, id: string): void {
    if (entity === 'issue') {
      const under = (row: Row) => row.issue_id === id;
      const events = new Set(
        [...this.table('activity_event').values()].filter(under).map((event) => event.id as string),
      );
      this.removeWhere('activity_event_ref', (row) => events.has(row.activity_event_id as string));
      for (const child of [
        'issue_alias',
        'issue_label',
        'issue_git_link',
        'issue_github',
        'comment',
        'reaction',
        'activity_event',
        'assignment_marker',
        'notification',
        'issue_subscription',
        'issue_reminder',
      ] as const) {
        this.removeWhere(child, under);
      }
      // Either end: a relation is held only while both issues are.
      this.removeWhere('issue_relation', (row) => row.issue_id === id || row.related_issue_id === id);
    }
    this.table(entity).delete(id);
  }
}

const shown = (value: unknown) => JSON.stringify(value)?.slice(0, 160);

/** What differs between the rows a person must hold and the rows they hold, at most `limit` sentences. */
export function diffCopies(expected: CopyRows, actual: CopyRows, limit = 12): string[] {
  const problems: string[] = [];
  for (const entity of syncEntities) {
    const want = expected.get(entity) ?? new Map<string, Row>();
    const have = actual.get(entity) ?? new Map<string, Row>();
    for (const [id, row] of want) {
      const held = have.get(id);
      if (!held) problems.push(`missing ${entity} ${id}: ${shown(row)}`);
      else if (!isDeepStrictEqual(held, row)) {
        const key = Object.keys(row).find((name) => !isDeepStrictEqual(held[name], row[name]));
        problems.push(
          `${entity} ${id} differs in ${key}: held ${shown(key && held[key])}, server ${shown(key && row[key])}`,
        );
      }
    }
    for (const [id, row] of have)
      if (!want.has(id)) problems.push(`extra ${entity} ${id} (must not be held): ${shown(row)}`);
  }
  return problems.slice(0, limit);
}

// --- Invariant 1: no pulled row is outside the puller's visible projects ---

/** Why a row of a pull's `changes` is not one the person may receive, or null. */
function outOfScope(
  world: World,
  workspaceId: string,
  userId: string,
  seen: { projects: Set<string>; teams: Set<string>; people: Set<string> | null },
  entity: SyncEntity,
  row: Row,
): string | null {
  const issues = byId(world.rows.issue);
  const events = byId(world.rows.activity_event);
  const issueSeen = (issueId: unknown) => {
    const issue = issues.get(issueId as string);
    return issue !== undefined && !world.deletedIssueIds.has(issue.id) && seen.projects.has(issue.project_id);
  };
  switch (entity) {
    case 'workspace':
      return row.id === workspaceId ? null : 'another workspace';
    case 'git_settings':
      return row.workspace_id === workspaceId ? null : 'another workspace';
    case 'user':
      if (seen.people && !seen.people.has(row.id as string)) return 'a person this guest may not know of';
      return world.rows.workspace_member.some((m) => m.workspace_id === workspaceId && m.user_id === row.id)
        ? null
        : 'a person outside the workspace';
    case 'workspace_member':
      if (seen.people && !seen.people.has(row.user_id as string)) return 'a person this guest may not know of';
      return row.workspace_id === workspaceId ? null : 'another workspace';
    case 'label':
      return row.workspace_id === workspaceId ? null : 'another workspace';
    case 'initiative':
    case 'initiative_update':
      // `seen.people` is null for everyone but a guest.
      if (seen.people) return 'an initiative, sent to a guest';
      return row.workspace_id === workspaceId ? null : 'another workspace';
    case 'team':
      return seen.teams.has(row.id as string) ? null : 'a team the person cannot see';
    case 'team_member':
      return seen.teams.has(row.team_id as string) ? null : 'a team the person cannot see';
    case 'team_status':
    case 'cycle':
      return seen.teams.has(row.team_id as string) ? null : 'a team the person cannot see';
    case 'project':
      return seen.projects.has(row.id as string) ? null : 'a project the person cannot see';
    case 'project_member':
    case 'milestone':
    case 'project_update':
    case 'project_update_comment':
    case 'project_update_reaction':
      return seen.projects.has(row.project_id as string) ? null : 'a project the person cannot see';
    case 'initiative_project':
      if (seen.people) return 'an initiative, sent to a guest';
      return seen.projects.has(row.project_id as string) ? null : 'a project the person cannot see';
    case 'issue':
      if (world.deletedIssueIds.has(row.id as string)) return 'a deleted issue';
      return seen.projects.has(row.project_id as string) ? null : 'a project the person cannot see';
    case 'issue_alias':
      return issueSeen(row.issue_id) && seen.projects.has(row.project_id as string)
        ? null
        : 'an issue or a project the person cannot see';
    case 'issue_relation':
      return issueSeen(row.issue_id) && issueSeen(row.related_issue_id)
        ? null
        : 'an issue in a project the person cannot see';
    case 'issue_label':
    case 'issue_git_link':
    case 'issue_github':
    case 'comment':
    case 'reaction':
    case 'activity_event':
      return issueSeen(row.issue_id) ? null : 'an issue in a project the person cannot see';
    case 'activity_event_ref': {
      const event = events.get(row.activity_event_id as string);
      return event && issueSeen(event.issue_id) && seen.projects.has(row.project_id as string)
        ? null
        : 'an issue or a project the person cannot see';
    }
    case 'assignment_marker':
      return row.user_id === userId && issueSeen(row.issue_id)
        ? null
        : "someone else's marker, or one on an issue the person cannot see";
    case 'saved_view':
      if (row.workspace_id !== workspaceId) return 'another workspace';
      if (row.user_id === userId && row.shared_with_team_id === null) return null;
      return row.shared_with_team_id !== null &&
        seen.teams.has(row.shared_with_team_id as string) &&
        (row.project_id === null || seen.projects.has(row.project_id as string))
        ? null
        : "someone else's saved view, or one shared with a team or project the person cannot see";
    case 'dashboard':
      if (row.workspace_id !== workspaceId) return 'another workspace';
      if (row.shared_with_team_id === null) return row.user_id === userId ? null : "someone else's dashboard";
      return seen.teams.has(row.shared_with_team_id as string)
        ? null
        : 'a dashboard shared with a team the person cannot see';
    case 'notification':
    case 'issue_subscription':
    case 'issue_reminder':
      return row.user_id === userId && issueSeen(row.issue_id)
        ? null
        : "someone else's notification or subscription, or one about an issue the person cannot see";
    case 'page_notification':
    case 'page_subscription':
      if (row.user_id !== userId || row.workspace_id !== workspaceId) return "someone else's notification";
      if (row.document_id !== null) return documentOutOfScope(world, workspaceId, seen, row.document_id as string);
      return seen.people === null ? null : 'an initiative notification, sent to a guest';
    case 'notification_preference':
      return row.user_id === userId && row.workspace_id === workspaceId ? null : "someone else's preference";
    case 'group_collapse':
      return row.user_id === userId && row.workspace_id === workspaceId ? null : "someone else's group collapse";
    case 'favorite':
      return row.user_id === userId && row.workspace_id === workspaceId ? null : "someone else's favorite";
    case 'issue_template':
      if (row.workspace_id !== workspaceId) return 'another workspace';
      if (row.project_id !== null) {
        return seen.projects.has(row.project_id as string) ? null : 'a project the person cannot see';
      }
      if (row.team_id === null) return seen.people === null ? null : 'a workspace template, sent to a guest';
      return seen.teams.has(row.team_id as string) ? null : 'a team the person cannot see';
    case 'document_template':
      if (row.workspace_id !== workspaceId) return 'another workspace';
      if (row.team_id === null) return seen.people === null ? null : 'a workspace template, sent to a guest';
      return seen.teams.has(row.team_id as string) ? null : 'a team the person cannot see';
    case 'document':
      return documentOutOfScope(world, workspaceId, seen, row.id as string);
    case 'document_comment':
      if (world.goneDocumentRowIds.has(row.id as string)) return 'a deleted comment';
      return documentOutOfScope(world, workspaceId, seen, row.document_id as string);
  }
}

function documentOutOfScope(
  world: World,
  workspaceId: string,
  seen: { projects: Set<string>; teams: Set<string>; people: Set<string> | null },
  documentId: string,
): string | null {
  const found = world.rows.document.find((row) => row.id === documentId);
  if (found?.workspace_id !== workspaceId) return 'another workspace';
  if (world.goneDocumentRowIds.has(documentId)) return 'a deleted document';
  if (found.project_id !== null) return seen.projects.has(found.project_id) ? null : 'a project the person cannot see';
  if (found.team_id === null) return seen.people === null ? null : 'a workspace document, sent to a guest';
  return seen.teams.has(found.team_id) ? null : 'a team the person cannot see';
}

const sameSet = (a: Iterable<string>, b: Iterable<string>) => {
  const left = new Set(a);
  const right = new Set(b);
  return left.size === right.size && [...left].every((id) => right.has(id));
};

/**
 * Invariant 1, and the rest of what a `changes` answer promises (sync-protocol.md, "What the server does on pull"):
 * every upserted row is inside what the person sees now; `purge` is what they hold and no longer see, `bootstrap` what
 * they see and don't hold; each row is sent once; the cursor is the workspace's last change.
 */
export function checkPullResponse(
  world: World,
  workspaceId: string,
  userId: string,
  request: PullRequest,
  response: ChangesResponse,
): string[] {
  const problems: string[] = [];
  const seen = {
    projects: visibleProjectIds(world, workspaceId, userId),
    teams: visibleTeamIds(world, workspaceId, userId),
    people: knownPeople(world, workspaceId, userId),
  };
  const sent = new Set<string>();
  for (const change of response.changes) {
    const key = `${change.entity} ${change.id}`;
    if (sent.has(key)) problems.push(`${key} is sent twice`);
    sent.add(key);
    if (change.op === 'upsert') {
      const why = outOfScope(world, workspaceId, userId, seen, change.entity, change.row as Row);
      if (why) problems.push(`LEAK: ${key} is an upsert of ${why}`);
    }
  }
  const held = request.held;
  const expectedPurge = {
    projects: held.projects.filter((id) => !seen.projects.has(id)),
    teams: held.teams.filter((id) => !seen.teams.has(id)),
  };
  if (!sameSet(response.purge.projects, expectedPurge.projects)) {
    problems.push(`purge.projects is ${shown(response.purge.projects)}, expected ${shown(expectedPurge.projects)}`);
  }
  if (!sameSet(response.purge.teams, expectedPurge.teams)) {
    problems.push(`purge.teams is ${shown(response.purge.teams)}, expected ${shown(expectedPurge.teams)}`);
  }
  const expectedBootstrap = {
    projects: [...seen.projects].filter((id) => !held.projects.includes(id)),
    teams: [...seen.teams].filter((id) => !held.teams.includes(id)),
  };
  if (!sameSet(response.bootstrap.projects, expectedBootstrap.projects)) {
    problems.push(
      `bootstrap.projects is ${shown(response.bootstrap.projects)}, expected ${shown(expectedBootstrap.projects)}`,
    );
  }
  if (!sameSet(response.bootstrap.teams, expectedBootstrap.teams)) {
    problems.push(`bootstrap.teams is ${shown(response.bootstrap.teams)}, expected ${shown(expectedBootstrap.teams)}`);
  }
  if (response.bootstrap.workspace !== (request.cursor === null)) {
    problems.push(`bootstrap.workspace is ${response.bootstrap.workspace} for cursor ${shown(request.cursor)}`);
  }
  if (response.cursor !== String(world.lastSeq)) {
    problems.push(`cursor is ${response.cursor}, the workspace's last change is ${world.lastSeq}`);
  }
  return problems;
}

// --- Invariant 4: issue numbers are unique per project and never reused ---

/** Remembers every issue number ever seen, so a number given to a second issue (or taken back) is caught. */
export class NumberLedger {
  private readonly issueOf = new Map<string, string>();
  private readonly highest = new Map<string, number>();
  private readonly nextBefore = new Map<string, number>();

  check(world: World): string[] {
    const problems: string[] = [];
    const aliases = new Map<string, string>();
    for (const alias of world.rows.issue_alias) {
      const key = `${alias.project_id}#${alias.number}`;
      const other = aliases.get(key);
      if (other !== undefined && other !== alias.issue_id)
        problems.push(`${key} belongs to two issues: ${other}, ${alias.issue_id}`);
      aliases.set(key, alias.issue_id);
      const earlier = this.issueOf.get(key);
      if (earlier !== undefined && earlier !== alias.issue_id) {
        problems.push(`${key} was issue ${earlier} and is now issue ${alias.issue_id}: a number was reused`);
      }
      this.issueOf.set(key, alias.issue_id);
      this.highest.set(alias.project_id, Math.max(this.highest.get(alias.project_id) ?? 0, alias.number));
    }
    for (const [key, issueId] of this.issueOf) {
      if (!aliases.has(key)) problems.push(`${key} (issue ${issueId}) was given and is gone from issue_alias`);
    }
    for (const issue of world.rows.issue) {
      if (aliases.get(`${issue.project_id}#${issue.number}`) !== issue.id) {
        problems.push(`issue ${issue.id} is ${issue.project_id}#${issue.number} and has no alias for it`);
      }
    }
    for (const [projectId, next] of world.nextIssueNumber) {
      const highest = this.highest.get(projectId) ?? 0;
      if (next <= highest) problems.push(`project ${projectId} counter is ${next}, but number ${highest} was given`);
      const before = this.nextBefore.get(projectId);
      if (before !== undefined && next < before)
        problems.push(`project ${projectId} counter went back from ${before} to ${next}`);
      this.nextBefore.set(projectId, next);
    }
    return problems;
  }
}

// --- Invariant 5: every change has an Activity entry with its author ---

/**
 * What one push changed (`before` to `after`) and the Activity it has to leave: every issue created or changed
 * has an entry of the matching kind, every comment created, edited or deleted one with its `comment_id`, and every new
 * entry was written by one of `actorIds`, the people who pushed (also the automatic unassignments of D9). One person for
 * a push of its own; several for pushes that ran at the same time, where the entries can't be told apart.
 */
export function checkActivity(before: World, after: World, actorIds: readonly string[]): string[] {
  const problems: string[] = [];
  const known = new Set(before.rows.activity_event.map((event) => event.id));
  const fresh = after.rows.activity_event.filter((event) => !known.has(event.id));
  for (const event of fresh) {
    if (!actorIds.includes(event.actor_id)) {
      problems.push(
        `activity ${event.id} (${event.kind}) was written as ${event.actor_id}, not by a pusher (${actorIds.join(', ')})`,
      );
    }
  }
  const expect = (
    issueId: string,
    kind: string,
    why: string,
    match: (data: unknown, commentId: string | null) => boolean = () => true,
  ) => {
    const found = fresh.some(
      (event) => event.issue_id === issueId && event.kind === kind && match(event.data, event.comment_id),
    );
    if (!found) problems.push(`${why}: no ${kind} Activity entry for issue ${issueId}`);
  };

  const issuesBefore = byId(before.rows.issue);
  const labelsOf = (world: World) => {
    const map = new Map<string, Set<string>>();
    for (const row of world.rows.issue_label)
      map.set(row.issue_id, (map.get(row.issue_id) ?? new Set()).add(row.label_id));
    return map;
  };
  const labelsBefore = labelsOf(before);
  const labelsAfter = labelsOf(after);
  // Deleting or merging a label changes many issues and writes no entry: it is a change of the workspace's labels.
  const stillThere = new Set(after.rows.label.map((row) => row.id));
  const gone = new Set(before.rows.label.map((row) => row.id).filter((id) => !stillThere.has(id)));
  for (const issue of after.rows.issue) {
    const old = issuesBefore.get(issue.id);
    if (!old) {
      expect(issue.id, 'issue_created', 'a new issue');
      continue;
    }
    const changed = (field: keyof typeof issue, kind: string) => {
      if (!isDeepStrictEqual(old[field], issue[field])) expect(issue.id, kind, `${field} changed`);
    };
    changed('title', 'title_changed');
    changed('description_version', 'description_changed');
    changed('status', 'status_changed');
    changed('priority', 'priority_changed');
    changed('assignee_id', 'assignee_changed');
    changed('due_date', 'due_date_changed');
    changed('estimate', 'estimate_changed');
    changed('parent_id', 'parent_changed');
    changed('project_id', 'moved');
    changed('archived_at', issue.archived_at === null ? 'unarchived' : 'archived');
    const wasDeleted = before.deletedIssueIds.has(issue.id);
    if (wasDeleted !== after.deletedIssueIds.has(issue.id)) {
      expect(issue.id, wasDeleted ? 'restored' : 'deleted', wasDeleted ? 'restored' : 'deleted');
    }
    const was = labelsBefore.get(issue.id) ?? new Set<string>();
    const is = labelsAfter.get(issue.id) ?? new Set<string>();
    const merged = [...was].some((labelId) => gone.has(labelId));
    for (const labelId of is) {
      if (!was.has(labelId) && !merged)
        expect(issue.id, 'label_added', `label ${labelId} added`, (data) => (data as Row)?.label_id === labelId);
    }
    for (const labelId of was) {
      if (!is.has(labelId) && !gone.has(labelId))
        expect(issue.id, 'label_removed', `label ${labelId} removed`, (data) => (data as Row)?.label_id === labelId);
    }
  }
  // A relation added or removed has an entry on both of its issues (#424, P15).
  const relationsBefore = byId(before.rows.issue_relation);
  const relationsAfter = byId(after.rows.issue_relation);
  for (const [id, row] of relationsAfter) {
    if (relationsBefore.has(id)) continue;
    for (const issueId of [row.issue_id, row.related_issue_id]) {
      expect(issueId as string, 'relation_added', `relation ${id} added`);
    }
  }
  for (const [id, row] of relationsBefore) {
    if (relationsAfter.has(id)) continue;
    for (const issueId of [row.issue_id, row.related_issue_id]) {
      expect(issueId as string, 'relation_removed', `relation ${id} removed`);
    }
  }
  const commentsBefore = byId(before.rows.comment);
  const commentsAfter = byId(after.rows.comment);
  for (const comment of after.rows.comment) {
    const old = commentsBefore.get(comment.id);
    const about = (commentId: string | null) => commentId === comment.id;
    if (!old) expect(comment.issue_id, 'comment_created', `comment ${comment.id} created`, (_, id) => about(id));
    else if (old.body !== comment.body || old.edited_at !== comment.edited_at) {
      expect(comment.issue_id, 'comment_edited', `comment ${comment.id} edited`, (_, id) => about(id));
    }
    if (old && (old.resolved_at === null) !== (comment.resolved_at === null)) {
      const kind = comment.resolved_at === null ? 'comment_unresolved' : 'comment_resolved';
      expect(comment.issue_id, kind, `comment ${comment.id} ${kind}`, (_, id) => about(id));
    }
  }
  for (const comment of before.rows.comment) {
    if (!commentsAfter.has(comment.id)) {
      expect(comment.issue_id, 'comment_deleted', `comment ${comment.id} deleted`, (_, id) => id === comment.id);
    }
  }
  return problems;
}

// --- Rules that span tables (data-model.md), checked after every step ---

export function checkRules(world: World, workspaceId: string): string[] {
  const problems: string[] = [];
  const { rows } = world;
  const members = rows.workspace_member.filter((row) => row.workspace_id === workspaceId);
  if (!members.some((row) => row.role === 'owner' && row.removed_at === null)) {
    problems.push('the workspace has no current owner (D10)');
  }
  const current = new Set(members.filter((row) => row.removed_at === null).map((row) => row.user_id));
  const projects = byId(rows.project);
  // Label groups (#697): a group is on no issue and in no group, and an issue has one label of a group.
  const labels = byId(rows.label);
  for (const row of rows.label) {
    if (row.parent_id === null) continue;
    const group = labels.get(row.parent_id);
    if (!group?.is_group || row.is_group) problems.push(`label ${row.id} is not in a proper group`);
  }
  const slots = new Set<string>();
  for (const row of rows.issue_label) {
    const applied = labels.get(row.label_id);
    if (applied?.is_group) problems.push(`group ${applied.id} is on issue ${row.issue_id}`);
    if (!applied?.parent_id) continue;
    const slot = `${row.issue_id}#${applied.parent_id}`;
    if (slots.has(slot)) problems.push(`issue ${row.issue_id} has two labels of group ${applied.parent_id}`);
    slots.add(slot);
  }
  const teamMembers = new Set(rows.team_member.map((row) => `${row.team_id}#${row.user_id}`));
  for (const row of rows.team_member) {
    const team = rows.team.find((candidate) => candidate.id === row.team_id);
    if (team?.workspace_id === workspaceId && !current.has(row.user_id)) {
      problems.push(`user ${row.user_id} is in team ${row.team_id} but not a current member of the workspace`);
    }
  }
  for (const row of rows.project_member) {
    const target = projects.get(row.project_id);
    if (!target) continue;
    if (target.access === 'public')
      problems.push(`public project ${target.id} has a project_member row for ${row.user_id}`);
    if (!teamMembers.has(`${target.team_id}#${row.user_id}`)) {
      problems.push(`user ${row.user_id} is in project ${target.id} but not in its team`);
    }
  }
  for (const team of rows.team.filter((row) => row.workspace_id === workspaceId)) {
    // Sub-teams are one level deep, and one of a private team is private (#715).
    if (team.parent_id) {
      const parent = rows.team.find((candidate) => candidate.id === team.parent_id);
      if (!parent || parent.parent_id !== null) problems.push(`team ${team.id} is not one level under a team`);
      if (parent?.access === 'private' && team.access === 'public') {
        problems.push(`team ${team.id} is a public sub-team of a private team`);
      }
    }
    const triage = projects.get(team.default_project_id);
    if (triage?.access !== 'public' || triage.archived_at !== null || triage.team_id !== team.id) {
      problems.push(`the Triage project of team ${team.id} is not a public, unarchived project of the team (D21)`);
    }
  }
  // Documents (#710): a parent is a live document of the same place.
  const documents = byId(rows.document);
  for (const row of rows.document) {
    if (row.parent_id === null || world.goneDocumentRowIds.has(row.id)) continue;
    const parent = documents.get(row.parent_id);
    if (!parent || world.goneDocumentRowIds.has(parent.id)) problems.push(`document ${row.id}: its parent is gone`);
    else if (parent.team_id !== row.team_id || parent.project_id !== row.project_id) {
      problems.push(`document ${row.id}: its parent is in another place`);
    }
  }
  const issues = byId(rows.issue);
  const markers = new Map(rows.assignment_marker.map((row) => [row.issue_id, row]));
  for (const target of rows.project) {
    if (target.workspace_id !== workspaceId || !target.lead_id) continue;
    if (!visibleProjectIds(world, workspaceId, target.lead_id).has(target.id)) {
      problems.push(`project ${target.id} is led by ${target.lead_id}, who cannot see it`);
    }
  }
  for (const issue of rows.issue) {
    const place = projects.get(issue.project_id);
    if (place?.workspace_id !== workspaceId) continue;
    if (issue.assignee_id !== null) {
      if (!visibleProjectIds(world, workspaceId, issue.assignee_id).has(issue.project_id)) {
        problems.push(`issue ${issue.id} is assigned to ${issue.assignee_id}, who cannot see its project (D9)`);
      }
      if (markers.get(issue.id)?.user_id !== issue.assignee_id) {
        problems.push(
          `issue ${issue.id} is assigned to ${issue.assignee_id}, but its marker is ${shown(markers.get(issue.id))}`,
        );
      }
    } else if (markers.has(issue.id)) problems.push(`issue ${issue.id} has no assignee but has a marker`);
    if (issue.parent_id !== null) {
      const parent = issues.get(issue.parent_id);
      if (!parent || parent.project_id !== issue.project_id)
        problems.push(`issue ${issue.id}: its parent is missing or in another project`);
      // One in the trash keeps its parent, which may become a sub-issue meanwhile: restoring checks the rule again.
      else if (parent.parent_id !== null && !world.deletedIssueIds.has(issue.id))
        problems.push(`issue ${issue.id}: its parent is a sub-issue (one level only)`);
    }
  }
  return problems;
}
