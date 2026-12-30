import { type SyncEntity, type SyncVector, syncEntities } from '@thrustq/shared';
import { eq, getTableColumns, max, sql } from 'drizzle-orm';
import type { PgTable } from 'drizzle-orm/pg-core';
import type { Db } from '../database/database.js';
import { issueAlias, project, user, workspace } from '../database/schema.js';
import { createWorkspaceCounter } from '../sync/change-writer.js';
import { syncTableOf } from '../sync/sync-rows.js';

// What the server runners of the shared vectors need to put a vector in the database (sync-vectors/README.md,
// "Seeding"): used by `push-vectors.spec.ts`, which checks the vectors, and `record-vector.spec.ts`, which writes them.

export const tableOf = syncTableOf;

export const toCamel = (key: string) => key.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase());
export const toSnake = (key: string) => key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);

export type Columns = ReturnType<typeof getTableColumns<PgTable>>;
export const columnsOf = (entity: SyncEntity): Columns => getTableColumns(tableOf(entity));

export const column = (entity: SyncEntity, wireKey: string) => {
  const found = columnsOf(entity)[toCamel(wireKey)];
  if (!found) throw new Error(`${entity} has no column ${wireKey}`);
  return found;
};

/** A wire row as the table's insert values: camelCase keys, timestamps as dates. */
function fromWire(entity: SyncEntity, row: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(row).map(([key, value]) => [
      toCamel(key),
      column(entity, key).columnType === 'PgTimestamp' && typeof value === 'string' ? new Date(value) : value,
    ]),
  );
}

/** A table row in wire form: snake_case keys, timestamps as RFC 3339 with milliseconds. */
export function toWire(row: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(row).map(([key, value]) => [toSnake(key), value instanceof Date ? value.toISOString() : value]),
  );
}

/** Seeds a vector as the README says ("Seeding"): directly, without changes, in one transaction. */
export async function seedVector(db: Db, vector: SyncVector): Promise<void> {
  const createdAt = vector.seed.workspace?.[0]?.created_at;
  await db.transaction(async (tx) => {
    // A vector holds the rows it says: a team gets no default statuses unless its seed lists them.
    await tx.execute(sql`alter table team disable trigger team_default_statuses`);
    for (const entity of syncEntities) {
      const rows = (vector.seed[entity] ?? []) as Record<string, unknown>[];
      if (rows.length === 0) continue;
      // The wire doesn't carry a user's timestamps: the workspace's `created_at`.
      const values = rows.map((row) =>
        fromWire(entity, entity === 'user' ? { created_at: createdAt, updated_at: createdAt, ...row } : row),
      );
      await tx.insert(tableOf(entity)).values(values as never);
    }
    for (const { id } of vector.seed.workspace ?? []) await createWorkspaceCounter(tx, id);
    // `next_issue_number`: one more than the highest number of the project's aliases.
    const highest = await tx
      .select({ projectId: issueAlias.projectId, number: max(issueAlias.number) })
      .from(issueAlias)
      .groupBy(issueAlias.projectId);
    for (const { projectId, number } of highest) {
      await tx
        .update(project)
        .set({ nextIssueNumber: (number ?? 0) + 1, updatedAt: sql`${project.updatedAt}` })
        .where(eq(project.id, projectId));
    }
    // The deferred foreign key of a team's Triage project is checked now: a table with pending checks can't be altered.
    await tx.execute(sql`set constraints all immediate`);
    await tx.execute(sql`alter table team enable trigger team_default_statuses`);
  });
}

/** Empties every table: every row belongs to a workspace or a user, so the cascade reaches them all. */
export async function emptyDatabase(db: Db): Promise<void> {
  await db.execute(sql`truncate table ${workspace}, ${user} cascade`);
}
