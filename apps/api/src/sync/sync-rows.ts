import { type SyncEntity, type SyncRow, syncRowSchemas } from '@thrustq/shared';
import { asc, getTableColumns, type SQL, sql } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import { type Client, isAnyUuid } from '../database/database.js';
import {
  activityEvent,
  activityEventRef,
  assignmentMarker,
  comment,
  cycle,
  groupCollapse,
  issue,
  issueAlias,
  issueLabel,
  issueRelation,
  issueSubscription,
  label,
  notification,
  notificationPreference,
  project,
  projectMember,
  savedView,
  team,
  teamMember,
  user,
  workspace,
  workspaceMember,
} from '../database/schema.js';

// The synced tables and their rows on the wire (sync-protocol.md, "Rows on the wire"). The columns sent are exactly
// the keys of the shared row schema of each entity, so a column that isn't on the wire (`project.next_issue_number`,
// a user's sign-in data) is never read, let alone sent.

/** The table of each synced entity. */
export const syncTables: Partial<Record<SyncEntity, PgTable>> = {
  workspace,
  user,
  workspace_member: workspaceMember,
  label,
  team,
  team_member: teamMember,
  cycle,
  project,
  project_member: projectMember,
  issue,
  issue_alias: issueAlias,
  issue_label: issueLabel,
  issue_relation: issueRelation,
  comment,
  activity_event: activityEvent,
  activity_event_ref: activityEventRef,
  assignment_marker: assignmentMarker,
  saved_view: savedView,
  notification,
  issue_subscription: issueSubscription,
  notification_preference: notificationPreference,
  group_collapse: groupCollapse,
};

export function syncTableOf(entity: SyncEntity): PgTable {
  const table = syncTables[entity];
  if (!table) throw new Error(`Sync: ${entity} has no table yet`);
  return table;
}

const toCamel = (key: string) => key.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase());

/** The table's columns for the wire keys of an entity, keyed by wire key. */
function wireColumns(entity: SyncEntity): Record<string, PgColumn> {
  const columns = getTableColumns(syncTableOf(entity));
  return Object.fromEntries(
    Object.keys(syncRowSchemas[entity].shape).map((key) => {
      const column = columns[toCamel(key)];
      if (!column) throw new Error(`Sync: ${entity} has no column for ${key}`);
      return [key, column];
    }),
  );
}

/** A value as the wire has it: a timestamp as RFC 3339 in UTC with milliseconds; the rest as the driver gave it. */
const toWire = (value: unknown) => (value instanceof Date ? value.toISOString() : value);

/** Reads the current rows of `ids` in wire form, keyed by id. An id without a row is not in the map. */
export async function readWireRows<E extends SyncEntity>(
  client: Client,
  entity: E,
  ids: readonly string[],
): Promise<Map<string, SyncRow<E>>> {
  if (ids.length === 0) return new Map();
  const columns = wireColumns(entity);
  const idColumn = columns.id;
  if (!idColumn) throw new Error(`Sync: ${entity} has no id column`);
  const rows = await client.select(columns).from(syncTableOf(entity)).where(isAnyUuid(idColumn, ids));
  return new Map(
    rows.map((row) => {
      const wire = Object.fromEntries(Object.entries(row).map(([key, value]) => [key, toWire(value)]));
      return [wire.id as string, wire as SyncRow<E>];
    }),
  );
}

/**
 * Reads the current rows whose id is in `ids` (a subquery that selects ids) in wire form, ascending by id: the pull's
 * snapshot of one entity (sync-protocol.md, step 8).
 */
export async function readWireRowsIn<E extends SyncEntity>(client: Client, entity: E, ids: SQL): Promise<SyncRow<E>[]> {
  const columns = wireColumns(entity);
  const idColumn = columns.id;
  if (!idColumn) throw new Error(`Sync: ${entity} has no id column`);
  const rows = await client
    .select(columns)
    .from(syncTableOf(entity))
    .where(sql`${idColumn} in (${ids})`)
    .orderBy(asc(idColumn));
  return rows.map(
    (row) => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, toWire(value)])) as SyncRow<E>,
  );
}
