import { type SyncEntity, type SyncRow, syncRowSchemas } from '@thrustq/shared';
import { asc, getTableColumns, type SQL, sql } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import { type Client, isAnyUuid, type Transaction } from '../database/database.js';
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
  team_status: teamStatus,
  cycle,
  project,
  project_member: projectMember,
  milestone,
  project_update: projectUpdate,
  initiative,
  initiative_project: initiativeProject,
  initiative_update: initiativeUpdate,
  project_update_comment: projectUpdateComment,
  project_update_reaction: projectUpdateReaction,
  issue,
  issue_alias: issueAlias,
  issue_label: issueLabel,
  issue_relation: issueRelation,
  comment,
  reaction,
  activity_event: activityEvent,
  activity_event_ref: activityEventRef,
  assignment_marker: assignmentMarker,
  saved_view: savedView,
  dashboard,
  notification,
  page_notification: pageNotification,
  page_subscription: pageSubscription,
  issue_subscription: issueSubscription,
  issue_reminder: issueReminder,
  notification_preference: notificationPreference,
  group_collapse: groupCollapse,
  favorite,
  issue_git_link: issueGitLink,
  issue_github: issueGithub,
  git_settings: gitSettings,
  issue_template: issueTemplate,
  document,
  document_comment: documentComment,
  document_template: documentTemplate,
};

export function syncTableOf(entity: SyncEntity): PgTable {
  const table = syncTables[entity];
  if (!table) throw new Error(`Sync: ${entity} has no table yet`);
  return table;
}

const toCamel = (key: string) => key.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase());

/** Keys of a row schema that only a client fills in: the table has no column, and the wire never has them. */
export const CLIENT_KEYS: Partial<Record<SyncEntity, readonly string[]>> = {
  notification: ['initiative_id', 'document_id'],
};

/** The table's columns for the wire keys of an entity, keyed by wire key. */
function wireColumns(entity: SyncEntity): Record<string, PgColumn> {
  const columns = getTableColumns(syncTableOf(entity));
  return Object.fromEntries(
    Object.keys(syncRowSchemas[entity].shape)
      .filter((key) => !CLIENT_KEYS[entity]?.includes(key))
      .map((key) => {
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

/** Rows a cursor gives at a time. */
export const ROWS_PER_BATCH = 2000;

/**
 * The value the database writes into a row's JSON so that it reads as `toWire` of what the driver gives for the column.
 * A column of another type has to be added here; `sync-rows.spec.ts` compares the two reads.
 */
function jsonValue(column: PgColumn, value: SQL): SQL {
  switch (column.getSQLType()) {
    case 'timestamp with time zone':
      // As `Date.toISOString`: UTC, and the microseconds beyond the millisecond cut off.
      return sql`to_char(${value} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;
    case 'uuid':
    case 'text':
    case 'smallint':
    case 'integer':
    case 'boolean':
    case 'date':
    case 'jsonb':
      return value;
    default:
      throw new Error(`Sync: no JSON form of a ${column.getSQLType()} column (${column.name})`);
  }
}

/**
 * The upsert changes of one entity's snapshot, a batch at a time through a server-side cursor, so a workspace's whole
 * history is never in memory at once (#617). Each is already JSON, ascending by id, with the row the database wrote: the
 * rows of a large workspace are read without an object made of any of them (#610).
 *
 * `from` gives the `from … where …` that selects the rows, over a subquery named `scope` which selects `columns` beside
 * an `id` of its own: the row's table is read once, in the same joins that decide its scope. It needs the caller's
 * transaction, and one batched read of an entity per transaction: the cursor is named after it and lasts until the
 * transaction ends.
 */
export async function* readUpsertsBatched(
  tx: Transaction,
  entity: SyncEntity,
  from: (columns: SQL) => SQL,
): AsyncGenerator<string[]> {
  const columns = Object.entries(wireColumns(entity));
  // Prefixed, so that no column of the row has the name of a scope column.
  const inner = (key: string) => sql.identifier(`wire_${key}`);
  const selected = sql.join(
    columns.map(([key, column]) => sql`${column} as ${inner(key)}`),
    sql`, `,
  );
  const row = sql.join(
    columns.map(([key, column]) => sql`${jsonValue(column, sql`scope.${inner(key)}`)} as ${sql.identifier(key)}`),
    sql`, `,
  );
  const cursor = sql.identifier(`wire_${entity}`);
  await tx.execute(sql`declare ${cursor} no scroll cursor for
    select wire.id, row_to_json(wire)::text as json from (select ${row} ${from(selected)}) as wire order by wire.id`);
  // The entity is one of the shared list and the id a uuid: neither needs escaping.
  const start = `{"entity":"${entity}","id":"`;
  for (;;) {
    const { rows } = await tx.execute<{ id: string; json: string }>(
      sql`fetch forward ${sql.raw(String(ROWS_PER_BATCH))} from ${cursor}`,
    );
    if (rows.length > 0) yield rows.map(({ id, json }) => `${start}${id}","op":"upsert","row":${json}}`);
    if (rows.length < ROWS_PER_BATCH) return;
  }
}

/**
 * `readWireRowsIn` for several entities in **one** statement: the rows of each, in wire form, ascending by id. For the
 * user scope (`userScopeEntities`), where every entity would otherwise cost the pull a statement of its own. `idsOf`
 * gives the subquery that selects the ids of one entity; an entity without rows is not in the map.
 *
 * Each row travels as JSON (`to_jsonb`), which is not always what the driver gives for the same column. A timestamp
 * comes as text with PostgreSQL's offset and microseconds, and is turned into the wire form here. A `bigint` or a
 * `numeric` would come as a JSON number, which loses digits past 2^53 (the driver gives a `numeric` as a string), and
 * a type with its own driver mapping (`bytea`, a custom type) skips that mapping. No column on the wire in the user
 * scope is one of these; an entity that adds one has to convert it here. `pull-user-scope.spec.ts` compares the two
 * reads.
 */
export async function readWireRowsGrouped(
  client: Client,
  entities: readonly SyncEntity[],
  idsOf: (entity: SyncEntity) => SQL,
  prefix: SQL = sql``,
): Promise<Map<SyncEntity, SyncRow<SyncEntity>[]>> {
  const result = new Map<SyncEntity, SyncRow<SyncEntity>[]>();
  if (entities.length === 0) return result;
  const timestamps = new Map<SyncEntity, string[]>();
  const selects = entities.map((entity) => {
    const columns = wireColumns(entity);
    const idColumn = columns.id;
    if (!idColumn) throw new Error(`Sync: ${entity} has no id column`);
    timestamps.set(
      entity,
      Object.keys(columns).filter((key) => columns[key]?.dataType === 'date'),
    );
    const list = sql.join(
      Object.entries(columns).map(([key, column]) => sql`${column} as ${sql.identifier(key)}`),
      sql`, `,
    );
    // The entity names are the constants of the shared list, so they are written into the text, not bound.
    return sql`select ${sql.raw(`'${entity}'`)} as entity, wire.id, to_jsonb(wire) as row
      from (select ${list} from ${syncTableOf(entity)} where ${idColumn} in (${idsOf(entity)})) as wire`;
  });
  const { rows } = await client.execute<{ entity: SyncEntity; row: Record<string, unknown> }>(
    sql`${prefix} select entity, row from (${sql.join(selects, sql` union all `)}) as grouped order by id`,
  );
  for (const { entity, row } of rows) {
    for (const key of timestamps.get(entity) ?? []) {
      const value = row[key];
      if (typeof value === 'string') row[key] = new Date(value).toISOString();
    }
    const list = result.get(entity);
    if (list) list.push(row as SyncRow<SyncEntity>);
    else result.set(entity, [row as SyncRow<SyncEntity>]);
  }
  return result;
}
