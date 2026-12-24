import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { RESOURCE_API_PAGE_DEFAULT, type SyncEntity, type SyncRow } from '@thrustq/shared';
import { and, asc, desc, eq, getTableColumns, type SQL, sql } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import type { RequestUser } from '../actor/actor-resolver.js';
import { Database, type Transaction } from '../database/database.js';
import { workspaceMember } from '../database/schema.js';
import { type Actor, PermissionService } from '../permission/permission.service.js';
import { scopeVisibleTo, workspaceRowVisibleToGuest } from '../permission/visibility.js';
import { scopeQuery } from '../sync/change-scope.js';
import { readWireRows, syncTableOf } from '../sync/sync-rows.js';
import { assertReaches } from './reach.js';

/** A page of rows, as `pageOf` of the shared schemas. */
export interface Page<E extends SyncEntity> {
  items: SyncRow<E>[];
  next_cursor: string | null;
}

export interface PageOptions {
  /** Narrows the rows, over the entity's own table. */
  readonly where?: SQL | undefined;
  /** By when the row was made. Ascending when left out. */
  readonly order?: 'asc' | 'desc';
  readonly limit?: string | undefined;
  readonly cursor?: string | undefined;
}

const cursorSchema = z.object({ t: z.iso.datetime({ precision: 6 }), id: z.uuid() });

const encode = (t: string, id: string) => Buffer.from(JSON.stringify({ t, id })).toString('base64url');

function decode(cursor: string): { t: string; id: string } {
  try {
    return cursorSchema.parse(JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')));
  } catch {
    throw new BadRequestException('The cursor is not valid');
  }
}

const columnOf = (table: PgTable, name: string): PgColumn => {
  const column = getTableColumns(table)[name];
  if (!column) throw new Error(`Resource API: no column ${name}`);
  return column;
};

/**
 * The reads of the resource API (#713). Which rows a person sees is not decided here: it is the sync pull's filter,
 * over the same scope queries (`scopeQuery`, `scopeVisibleTo`, and the guest's rule), so these routes show what the
 * web app's copy of the person holds and nothing more. A row in the trash is not found.
 */
@Injectable()
export class ResourceRows {
  constructor(
    private readonly database: Database,
    private readonly permissions: PermissionService,
  ) {}

  /** A page of the entity's rows the person sees in the workspace. 404 when they are not a current member of it. */
  page<E extends SyncEntity>(
    user: RequestUser,
    workspaceId: string,
    entity: E,
    options: PageOptions = {},
  ): Promise<Page<E>> {
    assertReaches(user, workspaceId);
    return this.database.snapshot(async (tx) => {
      const visible = await visibleRows(tx, this.permissions, { userId: user.userId, workspaceId }, entity);
      return this.read(tx, entity, visible, options);
    });
  }

  /** Every row of the entity the person sees that `where` selects, at most `max`, oldest first. */
  all<E extends SyncEntity>(
    user: RequestUser,
    workspaceId: string,
    entity: E,
    where: SQL,
    max = 500,
  ): Promise<SyncRow<E>[]> {
    assertReaches(user, workspaceId);
    return this.database.snapshot(async (tx) => {
      const visible = await visibleRows(tx, this.permissions, { userId: user.userId, workspaceId }, entity);
      const table = syncTableOf(entity);
      const id = columnOf(table, 'id');
      const order = getTableColumns(table).createdAt;
      const found = await tx
        .select({ id: sql<string>`${id}` })
        .from(table)
        .where(and(visible, where))
        .orderBy(...(order ? [asc(order), asc(id)] : [asc(id)]))
        .limit(max);
      return rowsInOrder(
        tx,
        entity,
        found.map((row) => row.id),
      );
    });
  }

  /** One row. 404 when the person does not see it in the workspace. */
  one<E extends SyncEntity>(user: RequestUser, workspaceId: string, entity: E, id: string): Promise<SyncRow<E>> {
    assertReaches(user, workspaceId);
    return this.database.snapshot(async (tx) => {
      const visible = await visibleRows(tx, this.permissions, { userId: user.userId, workspaceId }, entity);
      const table = syncTableOf(entity);
      const [found] = await tx
        .select({ id: sql<string>`${columnOf(table, 'id')}` })
        .from(table)
        .where(and(visible, eq(columnOf(table, 'id'), id.toLowerCase())));
      const [row] = found ? await rowsInOrder(tx, entity, [found.id]) : [];
      if (!row) throw new NotFoundException();
      return row;
    });
  }

  /**
   * The workspace of a row the request names by its id alone, for a route that then writes it or reads under it. 404
   * when the person does not see the row in any workspace, or the token may not reach that one.
   */
  async locate(user: RequestUser, entity: SyncEntity, id: string): Promise<string> {
    const rowId = id.toLowerCase();
    return this.database.snapshot(async (tx) => {
      const { rows } = await tx.execute<{ workspace_id: string }>(sql`
        select scope.workspace_id from (${scopeQuery(entity)}) as scope
        join ${workspaceMember} on ${workspaceMember.workspaceId} = scope.workspace_id
          and ${workspaceMember.userId} = ${user.userId} and ${workspaceMember.removedAt} is null
        where scope.id = ${rowId}`);
      const workspaceId = rows[0]?.workspace_id;
      if (!workspaceId) throw new NotFoundException();
      assertReaches(user, workspaceId);
      const visible = await visibleRows(tx, this.permissions, { userId: user.userId, workspaceId }, entity);
      const table = syncTableOf(entity);
      const [found] = await tx
        .select({ id: sql<string>`${columnOf(table, 'id')}` })
        .from(table)
        .where(and(visible, eq(columnOf(table, 'id'), rowId)));
      if (!found) throw new NotFoundException();
      return workspaceId;
    });
  }

  private async read<E extends SyncEntity>(
    tx: Transaction,
    entity: E,
    visible: SQL,
    { where, order = 'asc', limit, cursor }: PageOptions,
  ): Promise<Page<E>> {
    const table = syncTableOf(entity);
    const id = columnOf(table, 'id');
    const createdAt = columnOf(table, 'createdAt');
    const size = limit === undefined ? RESOURCE_API_PAGE_DEFAULT : Number(limit);
    const direction = order === 'asc' ? asc : desc;
    let after: SQL | undefined;
    if (cursor !== undefined) {
      const from = decode(cursor);
      const compare = order === 'asc' ? sql`>` : sql`<`;
      after = sql`(${createdAt}, ${id}) ${compare} (${from.t}::timestamptz, ${from.id}::uuid)`;
    }
    const found = await tx
      .select({
        id: sql<string>`${id}`,
        // To the microsecond: the wire form drops some, and two rows of one millisecond must not be skipped.
        at: sql<string>`to_char(${createdAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
      })
      .from(table)
      .where(and(visible, where, after))
      .orderBy(direction(createdAt), direction(id))
      .limit(size + 1);
    const page = found.slice(0, size);
    const last = page.at(-1);
    return {
      items: await rowsInOrder(
        tx,
        entity,
        page.map((row) => row.id),
      ),
      next_cursor: found.length > size && last ? encode(last.at, last.id) : null,
    };
  }
}

/**
 * The condition on the entity's table for the rows the person sees now: in the workspace, not in the trash, through
 * the pull's filter and, for a guest, the guest's. Also asserts the membership.
 */
export async function visibleRows(
  tx: Transaction,
  permissions: PermissionService,
  actor: Actor,
  entity: SyncEntity,
): Promise<SQL> {
  const guest = (await permissions.assertMember(tx, actor)).role === 'guest';
  const passes = scopeVisibleTo(actor.userId, {
    projectId: sql`scope.project_id`,
    refProjectId: sql`scope.ref_project_id`,
    teamId: sql`scope.team_id`,
    userId: sql`scope.user_id`,
  });
  const forGuest = guest
    ? workspaceRowVisibleToGuest(actor.userId, actor.workspaceId, {
        entity: sql.raw(`'${entity}'::text`),
        id: sql`scope.id`,
        teamId: sql`scope.team_id`,
        projectId: sql`scope.project_id`,
      })
    : sql`true`;
  return sql`${columnOf(syncTableOf(entity), 'id')} in (
    select scope.id from (${scopeQuery(entity)}) as scope
    where scope.workspace_id = ${actor.workspaceId} and not scope.gone and ${passes} and ${forGuest})`;
}

/** The wire rows of `ids`, in that order. */
async function rowsInOrder<E extends SyncEntity>(
  tx: Transaction,
  entity: E,
  ids: readonly string[],
): Promise<SyncRow<E>[]> {
  const rows = await readWireRows(tx, entity, ids);
  return ids.flatMap((id) => {
    const row = rows.get(id);
    return row ? [row] : [];
  });
}
