import { sql } from 'drizzle-orm';
import type { PgTable } from 'drizzle-orm/pg-core';
import type { Db, Transaction } from '../database/database.js';
import {
  activityEvent,
  assignmentMarker,
  comment,
  cycle,
  issue,
  issueAlias,
  issueLabel,
  issueRelation,
  issueSubscription,
  label,
  notification,
  project,
  projectMember,
  team,
  teamMember,
  user,
  workspace,
  workspaceMember,
} from '../database/schema.js';
import { changes, createWorkspaceCounter } from '../sync/change-writer.js';
import { DEFAULT_SEED_OPTIONS, generateSeed, type SeedData, type SeedOptions } from './seed-data.js';

/** Rows per `insert`: the widest table has about 15 columns, so a statement stays far below 65,535 parameters. */
const INSERT_CHUNK = 1000;
/** Ids per change-writer call: the scope lookups bind one parameter per id. */
const CHANGE_CHUNK = 5000;

/** How many rows of each kind were written. */
export interface SeedCounts {
  readonly users: number;
  readonly teams: number;
  readonly projects: number;
  readonly labels: number;
  readonly issues: number;
  readonly comments: number;
  readonly activityEvents: number;
  readonly cycles: number;
  readonly relations: number;
  readonly notifications: number;
}

async function insertAll<T extends PgTable>(tx: Transaction, table: T, rows: readonly T['$inferInsert'][]) {
  for (let from = 0; from < rows.length; from += INSERT_CHUNK) {
    await tx.insert(table).values(rows.slice(from, from + INSERT_CHUNK));
  }
}

async function recordUpserts(
  tx: Transaction,
  entity: Parameters<typeof changes.upsert>[1],
  rows: readonly { id: string }[],
) {
  for (let from = 0; from < rows.length; from += CHANGE_CHUNK) {
    await changes.upsert(
      tx,
      entity,
      rows.slice(from, from + CHANGE_CHUNK).map((row) => row.id),
    );
  }
}

/**
 * Writes `data` in one transaction: the rows directly (a thousand creates through the API would take minutes), then
 * their change log entries through the change writer, parents before the rows that name them. So a pull from nothing
 * gets the whole workspace and a pull from a cursor gets the same rows as changes. One transaction means a failed seed
 * leaves nothing behind.
 */
export async function writeSeed(db: Db, data: SeedData): Promise<void> {
  await db.transaction(async (tx) => {
    await insertAll(tx, user, data.users);
    await insertAll(tx, workspace, [data.workspace]);
    await createWorkspaceCounter(tx, data.workspace.id);
    await insertAll(tx, workspaceMember, data.workspaceMembers);
    // The team points at its Triage project and the project at its team, and the foreign key is checked at commit.
    await insertAll(tx, team, data.teams);
    await insertAll(tx, project, data.projects);
    // A cycle names its team, and an issue its cycle.
    await insertAll(tx, cycle, data.cycles);
    await insertAll(tx, teamMember, data.teamMembers);
    await insertAll(tx, projectMember, data.projectMembers);
    await insertAll(tx, label, data.labels);
    await insertAll(tx, issue, data.issues);
    await insertAll(tx, issueAlias, data.issueAliases);
    await insertAll(tx, issueLabel, data.issueLabels);
    await insertAll(tx, issueRelation, data.issueRelations);
    await insertAll(tx, assignmentMarker, data.assignmentMarkers);
    await insertAll(tx, comment, data.comments);
    await insertAll(tx, activityEvent, data.activityEvents);
    await insertAll(tx, notification, data.notifications);
    await insertAll(tx, issueSubscription, data.issueSubscriptions);

    // The order of the sync entities, as in the workspace creation.
    await recordUpserts(tx, 'workspace', [data.workspace]);
    await recordUpserts(tx, 'user', data.users);
    await recordUpserts(tx, 'workspace_member', data.workspaceMembers);
    await recordUpserts(tx, 'label', data.labels);
    await recordUpserts(tx, 'team', data.teams);
    await recordUpserts(tx, 'team_member', data.teamMembers);
    await recordUpserts(tx, 'cycle', data.cycles);
    await recordUpserts(tx, 'project', data.projects);
    await recordUpserts(tx, 'project_member', data.projectMembers);
    await recordUpserts(tx, 'issue', data.issues);
    await recordUpserts(tx, 'issue_alias', data.issueAliases);
    await recordUpserts(tx, 'issue_label', data.issueLabels);
    await recordUpserts(tx, 'issue_relation', data.issueRelations);
    await recordUpserts(tx, 'assignment_marker', data.assignmentMarkers);
    await recordUpserts(tx, 'comment', data.comments);
    await recordUpserts(tx, 'activity_event', data.activityEvents);
    await recordUpserts(tx, 'notification', data.notifications);
    await recordUpserts(tx, 'issue_subscription', data.issueSubscriptions);
  });
}

/** Whether the database already has people or a workspace: the seed is for an empty one. */
export async function hasData(db: Db): Promise<boolean> {
  const { rows } = await db.execute<{ found: boolean }>(
    sql`select (exists (select 1 from ${user}) or exists (select 1 from ${workspace})) as found`,
  );
  return rows[0]?.found === true;
}

/** Generates and writes the seed. Throws when the database is not empty. */
export async function seedDatabase(db: Db, options: SeedOptions = DEFAULT_SEED_OPTIONS): Promise<SeedCounts> {
  if (await hasData(db)) {
    throw new Error('The database is not empty. Seed an empty one, or pass --reset to a local database.');
  }
  const data = generateSeed(options);
  await writeSeed(db, data);
  return {
    users: data.users.length,
    teams: data.teams.length,
    projects: data.projects.length,
    labels: data.labels.length,
    issues: data.issues.length,
    comments: data.comments.length,
    activityEvents: data.activityEvents.length,
    cycles: data.cycles.length,
    relations: data.issueRelations.length,
    notifications: data.notifications.length,
  };
}
