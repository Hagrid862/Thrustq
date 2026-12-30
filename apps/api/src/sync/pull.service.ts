import { Injectable, Logger } from '@nestjs/common';
import {
  type PullRequest,
  type PullResponse,
  type SyncChange,
  type SyncChangeOp,
  type SyncEntity,
  syncEntities,
  type syncResetReasonSchema,
} from '@thrustq/shared';
import { and, asc, eq, or, type SQL, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { z } from 'zod';
import { Database, isAnyUuid, type Transaction } from '../database/database.js';
import { change, project, team, workspaceCounter } from '../database/schema.js';
import { captureError } from '../monitoring/monitoring.js';
import { type Actor, PermissionService } from '../permission/permission.service.js';
import {
  changeRebuildsGuest,
  projectVisibleTo,
  scopeVisibleTo,
  teamVisibleTo,
  workspaceRowVisibleToGuest,
} from '../permission/visibility.js';
import {
  type ChangeScope,
  currentScopesIn,
  currentScopesOfAll,
  scopeQuery,
  scopeQueryOfAll,
  scopeQueryWith,
  userScopeEntities,
} from './change-scope.js';
import { readUpsertsBatched, readWireRows, readWireRowsGrouped, readWireRowsIn, syncTables } from './sync-rows.js';

type ResetReason = z.infer<typeof syncResetReasonSchema>;
type PullChanges = Extract<PullResponse, { type: 'changes' }>;
type Bootstrap = PullChanges['bootstrap'];

/**
 * The entities whose rows grow with the issues of a workspace and its history: a snapshot reads them a batch at a time
 * (#617). The others are few and take one statement each.
 */
const BATCHED_ENTITIES: ReadonlySet<SyncEntity> = new Set([
  'issue',
  'issue_alias',
  'issue_label',
  'issue_relation',
  'comment',
  'reaction',
  'activity_event',
  'activity_event_ref',
  'issue_git_link',
  'issue_github',
  // A document holds up to 100,000 characters.
  'document',
  'document_comment',
]);

/**
 * A pull with a cursor is large, and waits its turn like a first sync (#629), when this many changes came after the
 * cursor, or the projects it bootstraps hold this many issues, comments and Activity entries.
 */
export const LARGE_PULL_CHANGES = 10_000;
export const LARGE_PULL_ROWS = 10_000;

/** Thrown inside the pull's transaction when the pull is large and the caller has no turn for it. */
class PullIsLarge extends Error {}

/** Takes a first sync as it is read: what comes ahead of the rows, then the rows, in the order of `changes`. */
export interface FirstSyncSink {
  head(head: Omit<PullChanges, 'changes'>): Promise<void>;
  /** Each change as its JSON. */
  changes(changes: readonly string[]): Promise<void>;
}

/** Thrown inside the pull's transaction to answer `reset`. */
class PullReset extends Error {
  constructor(
    readonly reason: ResetReason,
    detail: string,
  ) {
    super(detail);
  }
}

/** The protocol version 1 cursor: the decimal `seq` of the workspace's change log, no sign, no leading zeros. */
const CURSOR = /^(0|[1-9][0-9]*)$/;

/** The cursor as a `seq`, or null when it isn't one this server made. */
function parseCursor(cursor: string): number | null {
  if (!CURSOR.test(cursor)) return null;
  const seq = Number(cursor);
  return Number.isSafeInteger(seq) ? seq : null;
}

/** The last change of one row in the pull's window, and whether the person may receive it. */
interface LastChange extends ChangeScope {
  readonly entity: SyncEntity;
  readonly entityId: string;
  readonly seq: number;
  readonly op: SyncChangeOp;
  /** The change passes the pull filter for the person now. */
  readonly visible: boolean;
}

const sameScope = (a: ChangeScope, b: ChangeScope) =>
  a.projectId === b.projectId && a.refProjectId === b.refProjectId && a.teamId === b.teamId && a.userId === b.userId;

/**
 * `POST /api/sync/pull` after the request checks (sync-protocol.md, "What the server does on pull"). Everything is read
 * in one repeatable-read, read-only transaction (`Database.snapshot`), so the membership, the visibility, the rows and
 * the new cursor come from the same moment.
 *
 * The cursor and its resets, the visibility of the person's scopes, `purge` and `bootstrap`, the incremental changes
 * filtered by what the person can see **now** with their collapse and current rows, the snapshot of the bootstrap, and
 * the merge of both (#155, #156). The snapshot covers every synced table.
 */
@Injectable()
export class PullService {
  private readonly logger = new Logger(PullService.name);

  constructor(
    private readonly database: Database,
    private readonly permissions: PermissionService,
  ) {}

  /** Throws `NotFoundException` when the person is not a current member of the workspace. */
  pull(userId: string, request: PullRequest): Promise<PullResponse> {
    return this.answer(userId, request, false);
  }

  /** `pull`, unless it is large: then `null`, and no rows were read. */
  async pullIfSmall(userId: string, request: PullRequest): Promise<PullResponse | null> {
    try {
      return await this.answer(userId, request, true);
    } catch (error) {
      if (error instanceof PullIsLarge) return null;
      throw error;
    }
  }

  /** Throws `NotFoundException` when the person is not a current member of the workspace. */
  async assertMember(userId: string, workspaceId: string): Promise<void> {
    await this.database.snapshot((tx) => this.permissions.assertMember(tx, { userId, workspaceId }));
  }

  private async answer(userId: string, request: PullRequest, onlySmall: boolean): Promise<PullResponse> {
    const actor: Actor = { userId, workspaceId: request.workspace_id };
    try {
      return await this.database.snapshot((tx) => this.read(tx, actor, request, onlySmall));
    } catch (error) {
      if (!(error instanceof PullReset)) throw error;
      const log = { reason: error.reason, detail: error.message, userId, workspaceId: actor.workspaceId };
      if (error.reason === 'inconsistent') {
        this.logger.error(log);
        captureError(error, { source: 'sync_pull' });
      } else this.logger.warn(log);
      return { type: 'reset', reason: error.reason };
    }
  }

  /**
   * `pull` with `cursor: null`, handed to `sink` a batch at a time: the whole workspace can be larger than one
   * response object, or one string, can be (#617). There are no incremental changes, nothing to purge and no reason to
   * reset. The sink is called inside the snapshot's transaction, so it must not wait for the client. Throws
   * `NotFoundException`, before the sink is called, when the person is not a current member of the workspace.
   */
  async firstSync(userId: string, workspaceId: string, sink: FirstSyncSink): Promise<void> {
    const actor: Actor = { userId, workspaceId };
    await this.database.snapshot(async (tx) => {
      const guest = (await this.permissions.assertMember(tx, actor)).role === 'guest';
      const { lastSeq } = await this.counter(tx, workspaceId);
      const visible = await this.visibleScopes(tx, actor);
      const bootstrap: Bootstrap = { workspace: true, teams: [...visible.teams], projects: [...visible.projects] };
      await sink.head({ type: 'changes', cursor: String(lastSeq), purge: { teams: [], projects: [] }, bootstrap });
      for await (const changes of this.snapshotBatches(tx, actor, bootstrap, guest)) await sink.changes(changes);
    });
  }

  private async read(tx: Transaction, actor: Actor, request: PullRequest, onlySmall: boolean): Promise<PullResponse> {
    const guest = (await this.permissions.assertMember(tx, actor)).role === 'guest';

    // 1. The new cursor. Writers hold the counter row until they commit, so this snapshot has every change up to it.
    const { lastSeq, expiredSeq } = await this.counter(tx, actor.workspaceId);

    // 2. The cursor. `null` is the first sync: no incremental changes, the whole workspace as a snapshot.
    let after: number | null = null;
    if (request.cursor !== null) {
      const seq = parseCursor(request.cursor);
      if (seq === null) throw new PullReset('cursor_invalid', `cursor ${JSON.stringify(request.cursor)}`);
      if (seq > lastSeq) throw new PullReset('cursor_ahead', `cursor ${seq} > last_seq ${lastSeq}`);
      // Changes up to `expired_seq` may be gone from the log, so the window after this cursor isn't complete.
      if (seq < expiredSeq) throw new PullReset('cursor_expired', `cursor ${seq} < expired_seq ${expiredSeq}`);
      after = seq;
    }

    // 3. Visibility: the projects and teams of this workspace the person can see now. Nothing else decides it.
    const visible = await this.visibleScopes(tx, actor);

    if (guest && after !== null) {
      const teams = [...visible.teams, ...request.held.teams];
      if (await this.guestMustRebuild(tx, actor, after, lastSeq, teams)) {
        throw new PullReset('cursor_expired', `the people a guest sees may have changed after ${after}`);
      }
    }

    // 4. Purge: held scopes the person can't see any more. A held id that doesn't exist, or is in another workspace,
    // is not visible here, so it is purged too.
    const purge = {
      teams: request.held.teams.filter((id) => !visible.teams.has(id)),
      projects: request.held.projects.filter((id) => !visible.projects.has(id)),
    };

    // 5. Bootstrap: visible scopes the client doesn't hold. With `cursor: null` it holds nothing.
    const heldTeams = new Set(request.held.teams);
    const heldProjects = new Set(request.held.projects);
    const bootstrap: Bootstrap = {
      workspace: after === null,
      teams: [...visible.teams].filter((id) => !heldTeams.has(id)),
      projects: [...visible.projects].filter((id) => !heldProjects.has(id)),
    };

    if (onlySmall && after !== null) {
      const manyChanges = lastSeq - after > LARGE_PULL_CHANGES;
      if (manyChanges || (await this.hasManyRows(tx, bootstrap.projects))) throw new PullIsLarge();
    }

    // 6–7. The incremental changes, collapsed, with their current rows. 8. The snapshot of the bootstrap.
    const incremental =
      after === null
        ? { changes: [], through: lastSeq }
        : await this.incrementalChanges(tx, actor, after, lastSeq, bootstrap, guest);
    const snapshot: SyncChange[] = [];
    for await (const batch of this.snapshotBatches(tx, actor, bootstrap, guest)) {
      for (const json of batch) snapshot.push(JSON.parse(json) as SyncChange);
    }

    // 9. Merge: a row in the snapshot is sent once, from there.
    const key = (entry: SyncChange) => `${entry.entity} ${entry.id}`;
    const inSnapshot = new Set(snapshot.map(key));
    const changes = [...incremental.changes.filter((entry) => !inSnapshot.has(key(entry))), ...snapshot];

    return { type: 'changes', cursor: String(incremental.through), purge, bootstrap, changes };
  }

  /**
   * Which people a guest knows of (docs/architecture/permissions.md, "Guests and people") follows memberships, roles and
   * team access, not a scope column of their rows. So a change to any of those that could matter rebuilds the guest's
   * copy: a `reset`, after which the first sync is filtered as the guest is now. That also covers the person having just
   * become a guest. `teamIds` are the teams they see and the ones they still hold.
   */
  private async guestMustRebuild(
    tx: Transaction,
    actor: Actor,
    after: number,
    lastSeq: number,
    teamIds: readonly string[],
  ): Promise<boolean> {
    const [found] = await tx
      .select({ seq: change.seq })
      .from(change)
      .where(
        and(
          eq(change.workspaceId, actor.workspaceId),
          sql`${change.seq} > ${after} and ${change.seq} <= ${lastSeq}`,
          changeRebuildsGuest({ entity: change.entity, teamId: change.teamId }, teamIds),
        ),
      )
      .limit(1);
    return found !== undefined;
  }

  /** Whether these projects hold `LARGE_PULL_ROWS` rows or more. Stops counting there. */
  private async hasManyRows(tx: Transaction, projects: readonly string[]): Promise<boolean> {
    if (projects.length === 0) return false;
    const inProjects = isAnyUuid(sql`issue.project_id`, projects);
    const { rows } = await tx.execute<{ rows: number }>(sql`
      select count(*)::int as rows from (
        select 1 from issue where ${inProjects}
        union all select 1 from comment join issue on issue.id = comment.issue_id where ${inProjects}
        union all select 1 from activity_event join issue on issue.id = activity_event.issue_id where ${inProjects}
        limit ${LARGE_PULL_ROWS}
      ) as counted
    `);
    return (rows[0]?.rows ?? 0) >= LARGE_PULL_ROWS;
  }

  private async counter(tx: Transaction, workspaceId: string): Promise<{ lastSeq: number; expiredSeq: number }> {
    const [counter] = await tx
      .select({ lastSeq: workspaceCounter.lastSeq, expiredSeq: workspaceCounter.expiredSeq })
      .from(workspaceCounter)
      .where(eq(workspaceCounter.workspaceId, workspaceId));
    if (!counter) throw new Error(`Pull: workspace ${workspaceId} has no workspace_counter row`);
    return counter;
  }

  /** Step 3: the projects and teams of the workspace the person can see, ascending by id. */
  private async visibleScopes(
    tx: Transaction,
    actor: Actor,
  ): Promise<{ projects: ReadonlySet<string>; teams: ReadonlySet<string> }> {
    const projects = await tx
      .select({ id: project.id })
      .from(project)
      .where(and(eq(project.workspaceId, actor.workspaceId), projectVisibleTo(actor.userId, project.id)))
      .orderBy(asc(project.id));
    const teams = await tx
      .select({ id: team.id })
      .from(team)
      .where(and(eq(team.workspaceId, actor.workspaceId), teamVisibleTo(actor.userId, team.id)))
      .orderBy(asc(team.id));
    return { projects: new Set(projects.map((row) => row.id)), teams: new Set(teams.map((row) => row.id)) };
  }

  /**
   * Step 8: every current row whose scope passes the pull filter and touches the bootstrap: one of its scope columns
   * is a bootstrapped project or team, or, on the first sync, any row of the workspace. A row's scope is the one an
   * upsert of it would get now (`scopeQuery`), the same rules the change writer and the consistency check use. So the
   * snapshot of a project also has the references that name it from other visible projects: `issue_alias` and
   * `activity_event_ref` rows with that project as `ref_project_id`.
   */
  private async *snapshotBatches(
    tx: Transaction,
    actor: Actor,
    bootstrap: Bootstrap,
    guest: boolean,
  ): AsyncGenerator<string[]> {
    const touches: SQL[] = [];
    if (bootstrap.projects.length > 0) {
      touches.push(isAnyUuid(sql`scope.project_id`, bootstrap.projects));
      touches.push(isAnyUuid(sql`scope.ref_project_id`, bootstrap.projects));
    }
    if (bootstrap.teams.length > 0) touches.push(isAnyUuid(sql`scope.team_id`, bootstrap.teams));
    if (!bootstrap.workspace && touches.length === 0) return;
    const inBootstrap = bootstrap.workspace ? sql`true` : (or(...touches) ?? sql`false`);
    const passes = scopeVisibleTo(actor.userId, {
      projectId: sql`scope.project_id`,
      refProjectId: sql`scope.ref_project_id`,
      teamId: sql`scope.team_id`,
      userId: sql`scope.user_id`,
    });

    const inScope = sql`scope.workspace_id = ${actor.workspaceId} and not scope.gone and ${passes} and ${inBootstrap}`;
    // A guest gets only some of the workspace-wide rows: some are batched, and some are the person's own (#810).
    const ofGuestRow = (entity: SQL): SQL =>
      guest
        ? sql`${inScope} and ${workspaceRowVisibleToGuest(actor.userId, actor.workspaceId, {
            entity,
            id: sql`scope.id`,
            teamId: sql`scope.team_id`,
            projectId: sql`scope.project_id`,
          })}`
        : inScope;
    const ofGuest = (entity: SyncEntity): SQL => ofGuestRow(sql.raw(`'${entity}'::text`));

    // The user scope in one statement: its ids pass the same filter, once for all of them.
    const grouped = userScopeEntities.filter((entity) => syncTables[entity]);
    const userRows = await readWireRowsGrouped(
      tx,
      grouped,
      (entity) => sql`select id from passing where entity = ${sql.raw(`'${entity}'`)}`,
      sql`with passing as materialized (
        select scope.entity, scope.id from (${scopeQueryOfAll(grouped)}) as scope
        where ${ofGuestRow(sql`scope.entity`)}
      )`,
    );

    // A cursor is planned for its first rows unless told otherwise; all of them are read here.
    await tx.execute(sql`set local cursor_tuple_fraction = 1`);
    const upsert = (entity: SyncEntity, rows: readonly { id: string }[]) =>
      rows.map((row) => JSON.stringify({ entity, id: row.id, op: 'upsert', row }));
    for (const entity of syncEntities) {
      if (!syncTables[entity]) continue;
      if (grouped.includes(entity)) {
        yield upsert(entity, userRows.get(entity) ?? []);
        continue;
      }
      if (BATCHED_ENTITIES.has(entity)) {
        yield* readUpsertsBatched(
          tx,
          entity,
          (columns) => sql`from (${scopeQueryWith(entity, columns)}) as scope where ${ofGuest(entity)}`,
        );
      } else {
        const ids = sql`select scope.id from (${scopeQuery(entity)}) as scope where ${ofGuest(entity)}`;
        yield upsert(entity, await readWireRowsIn(tx, entity, ids));
      }
    }
  }

  /**
   * Steps 6 and 7: of every row with a change in `(after, lastSeq]` that the person may receive or may hold, the
   * **last** change in that window, in `seq` order.
   *
   * The last change of a row is taken over every change in the window, not only the ones that pass the filter: a row
   * under an issue that moved to a project the person can't see has a visible `upsert` before the move and an
   * invisible one after it. Its last visible change no longer describes the row, so comparing the row with it would
   * answer a false `inconsistent`, and sending the row would leak it. Such a row is sent as a `delete` instead: its id
   * is one the person was allowed to receive, and the row is gone from what they can see. (The issue's own `delete`
   * already takes it along on the client; the extra `delete` is a no-op there.)
   *
   * Two kinds of row are sent, as a `delete`, though no change of theirs in the window is one the person may receive,
   * when their newest change **at the cursor** was an `upsert` they may receive, so the client may hold them
   * (decision 55):
   *
   * - A row that was deleted. One removed while its issue was in a project the person can't see has only invisible
   *   changes, and if the issue came back within the window, no `delete` of the issue takes it along.
   * - A saved view, an issue template or a document and its comments, the rows whose scope changes in place: a
   *   personal view shared with a team they lost since, a template that names a project they can't see now, a
   *   document moved there.
   *
   * Any other row the person can no longer see goes with the `delete` of its issue or with a purge.
   *
   * After a rollback the log still has changes of entities that only the newer build knows. They are passed over, where
   * reading their rows would fail every pull. `through`, the answer's cursor, then stays at `after`: a tab of the newer
   * build, still open, has not had them, and gets them once the server knows them again.
   */
  private async incrementalChanges(
    tx: Transaction,
    actor: Actor,
    after: number,
    lastSeq: number,
    bootstrap: Bootstrap,
    guest: boolean,
  ): Promise<{ changes: SyncChange[]; through: number }> {
    if (after >= lastSeq) return { changes: [], through: lastSeq };
    const held = alias(change, 'held_change');
    // The newest change of each row in the window, and beside it, for a delete, a saved view or an issue template, the row's newest change
    // at the cursor (one index lookup each). The pull filter is applied once, to both.
    const columns = (table: typeof change | typeof held) => sql`
      ${table.entity} as entity, ${table.entityId} as entity_id, ${table.seq} as seq, ${table.op} as op,
      ${table.projectId} as project_id, ${table.refProjectId} as ref_project_id, ${table.teamId} as team_id,
      ${table.userId} as user_id`;
    const scopes = scopeVisibleTo(actor.userId, {
      projectId: sql`candidate.project_id`,
      refProjectId: sql`candidate.ref_project_id`,
      teamId: sql`candidate.team_id`,
      userId: sql`candidate.user_id`,
    });
    const visible = guest
      ? sql`(${scopes} and ${workspaceRowVisibleToGuest(actor.userId, actor.workspaceId, {
          entity: sql`candidate.entity`,
          id: sql`candidate.entity_id`,
          teamId: sql`candidate.team_id`,
          projectId: sql`candidate.project_id`,
        })})`
      : scopes;
    const { rows } = await tx.execute<{
      entity: SyncEntity;
      entity_id: string;
      seq: string | number;
      op: SyncChangeOp;
      project_id: string | null;
      ref_project_id: string | null;
      team_id: string | null;
      user_id: string | null;
      visible: boolean;
    }>(sql`
      with in_window as materialized (
        select ${columns(change)},
          row_number() over (partition by ${change.entity}, ${change.entityId} order by ${change.seq} desc) as newest
        from ${change}
        where ${change.workspaceId} = ${actor.workspaceId} and ${change.seq} > ${after} and ${change.seq} <= ${lastSeq}
      ), candidate as (
        select entity, entity_id, seq, op, project_id, ref_project_id, team_id, user_id from in_window
        union all
        select at_cursor.*
        from in_window
        cross join lateral (
          select ${columns(held)}
          from ${change} as ${sql.identifier('held_change')}
          where ${held.workspaceId} = ${actor.workspaceId} and ${held.entity} = in_window.entity
            and ${held.entityId} = in_window.entity_id and ${held.seq} <= ${after}
          order by ${held.seq} desc
          limit 1
        ) as at_cursor
        where in_window.newest = 1
          and (in_window.op = 'delete'
            or in_window.entity in ('saved_view', 'dashboard', 'issue_template', 'document', 'document_comment'))
      )
      select entity, entity_id, seq, op, project_id, ref_project_id, team_id, user_id, visible
      from (
        select judged.*,
          -- Visible in the window, or the client may hold it: its row at the cursor was one the person may receive.
          bool_or(visible and (seq > ${after} or op = 'upsert')) over per_row as relevant,
          row_number() over (per_row order by seq desc) as position
        from (select candidate.*, ${visible} as visible from candidate) as judged
        window per_row as (partition by entity, entity_id)
      ) as window_changes
      where position = 1 and relevant
      order by seq
    `);
    const all: LastChange[] = rows.map((row) => ({
      entity: row.entity,
      entityId: row.entity_id,
      seq: Number(row.seq),
      op: row.op,
      projectId: row.project_id,
      refProjectId: row.ref_project_id,
      teamId: row.team_id,
      userId: row.user_id,
      visible: row.visible,
    }));
    // A visible upsert in a bootstrapped scope comes with the snapshot (step 6), so its row isn't read twice. A delete
    // is still sent: its row is gone, so the snapshot can't have it, and the client may hold it from another scope.
    const bootstrapped = new Set([...bootstrap.projects, ...bootstrap.teams]);
    const inBootstrap = (entry: LastChange) =>
      [entry.projectId, entry.refProjectId, entry.teamId].some((id) => id !== null && bootstrapped.has(id));
    const known = all.filter((entry) => syncTables[entry.entity]);
    const last = known.filter((entry) => !(entry.visible && entry.op === 'upsert' && inBootstrap(entry)));

    const upserts = new Map<SyncEntity, string[]>();
    for (const entry of last) {
      if (entry.visible && entry.op === 'upsert') {
        const ids = upserts.get(entry.entity);
        if (ids) ids.push(entry.entityId);
        else upserts.set(entry.entity, [entry.entityId]);
      }
    }
    const current = await this.currentRows(tx, actor, upserts);

    const changes = last.map((entry): SyncChange => {
      const { entity, entityId: id } = entry;
      if (!entry.visible || entry.op === 'delete') return { entity, id, op: 'delete' };
      const row = current.get(entity)?.rows.get(id);
      const scope = current.get(entity)?.scopes.get(id);
      // The log says the row exists with this scope; anything else is a disagreement, never a guess (ADR 0002).
      if (row === undefined || scope === undefined) {
        throw new PullReset('inconsistent', `${entity} ${id}: change ${entry.seq} is an upsert, the row is missing`);
      }
      if (!sameScope(scope, entry)) {
        throw new PullReset('inconsistent', `${entity} ${id}: change ${entry.seq} has another scope than the row`);
      }
      return { entity, id, op: 'upsert', row } as SyncChange;
    });
    return { changes, through: known.length < all.length ? after : lastSeq };
  }

  /**
   * The current rows and scopes of the changed rows. The entities of the user scope share one statement for the rows
   * and one for the scopes; every other entity has its own two.
   */
  private async currentRows(
    tx: Transaction,
    actor: Actor,
    upserts: ReadonlyMap<SyncEntity, readonly string[]>,
  ): Promise<Map<SyncEntity, { rows: Map<string, unknown>; scopes: Map<string, ChangeScope> }>> {
    const current = new Map<SyncEntity, { rows: Map<string, unknown>; scopes: Map<string, ChangeScope> }>();
    for (const [entity, ids] of upserts) {
      if (userScopeEntities.includes(entity)) continue;
      current.set(entity, {
        rows: await readWireRows(tx, entity, ids),
        scopes: await currentScopesIn(tx, entity, actor.workspaceId, ids),
      });
    }

    const grouped = userScopeEntities.filter((entity) => upserts.has(entity));
    if (grouped.length === 0) return current;
    // One list of ids for all of them, so the number of parameters doesn't grow with the entities.
    const ids = grouped.flatMap((entity) => upserts.get(entity) ?? []);
    const rows = await readWireRowsGrouped(
      tx,
      grouped,
      () => sql`select id from changed`,
      sql`with changed as materialized (select unnest(${sql.param(ids)}::uuid[]) as id)`,
    );
    const scopes = await currentScopesOfAll(tx, grouped, actor.workspaceId, ids);
    for (const entity of grouped) {
      current.set(entity, {
        rows: new Map((rows.get(entity) ?? []).map((row) => [row.id, row])),
        scopes: scopes.get(entity) ?? new Map(),
      });
    }
    return current;
  }
}
