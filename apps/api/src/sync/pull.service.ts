import { Injectable, Logger } from '@nestjs/common';
import type {
  PullRequest,
  PullResponse,
  SyncChange,
  SyncChangeOp,
  SyncEntity,
  syncResetReasonSchema,
} from '@thrustq/shared';
import { eq, sql } from 'drizzle-orm';
import type { z } from 'zod';
import { Database, type Transaction } from '../database/database.js';
import { change, workspaceCounter } from '../database/schema.js';
import { type Actor, PermissionService } from '../permission/permission.service.js';
import { scopeVisibleTo } from '../permission/visibility.js';
import { type ChangeScope, currentScopesIn } from './change-scope.js';
import { readWireRows } from './sync-rows.js';

type ResetReason = z.infer<typeof syncResetReasonSchema>;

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
 * Built here (#155): the cursor, the incremental changes filtered by what the person can see **now**, their collapse
 * and current rows, and the `reset` of a cursor this server didn't make or that is ahead of it, and of a log that
 * disagrees with the tables. Still to come: `purge`, `bootstrap` and the snapshot, and `cursor_expired` (#156); the
 * team, workspace and user scopes in the snapshot (#157). The seams are marked `#156` below.
 */
@Injectable()
export class PullService {
  private readonly logger = new Logger(PullService.name);

  constructor(
    private readonly database: Database,
    private readonly permissions: PermissionService,
  ) {}

  /** Throws `NotFoundException` when the person is not a current member of the workspace. */
  async pull(userId: string, request: PullRequest): Promise<PullResponse> {
    const actor: Actor = { userId, workspaceId: request.workspace_id };
    try {
      return await this.database.snapshot((tx) => this.read(tx, actor, request));
    } catch (error) {
      if (!(error instanceof PullReset)) throw error;
      const log = { reason: error.reason, detail: error.message, userId, workspaceId: actor.workspaceId };
      if (error.reason === 'inconsistent') this.logger.error(log);
      else this.logger.warn(log);
      return { type: 'reset', reason: error.reason };
    }
  }

  private async read(tx: Transaction, actor: Actor, request: PullRequest): Promise<PullResponse> {
    await this.permissions.assertMember(tx, actor);

    // 1. The new cursor. Writers hold the counter row until they commit, so this snapshot has every change up to it.
    const lastSeq = await this.lastSeq(tx, actor.workspaceId);

    // 2. The cursor. `null` is the first sync. Until the snapshot exists (#156) it is answered like a cursor before
    // the first change: the whole log, collapsed, which holds every row written since the workspace began.
    let after = 0;
    if (request.cursor !== null) {
      const seq = parseCursor(request.cursor);
      if (seq === null) throw new PullReset('cursor_invalid', `cursor ${JSON.stringify(request.cursor)}`);
      if (seq > lastSeq) throw new PullReset('cursor_ahead', `cursor ${seq} > last_seq ${lastSeq}`);
      // #156: `cursor_expired` when `seq` is older than the oldest kept change (the MVP keeps the whole log).
      after = seq;
    }

    // 3–5. #156: visibility of the held scopes, `purge` and `bootstrap` (with its snapshot, steps 8 and 9).

    // 6–7. The incremental changes, collapsed, with their current rows.
    const changes = await this.incrementalChanges(tx, actor, after, lastSeq);

    return {
      type: 'changes',
      cursor: String(lastSeq),
      purge: { teams: [], projects: [] },
      bootstrap: { workspace: false, teams: [], projects: [] },
      changes,
    };
  }

  private async lastSeq(tx: Transaction, workspaceId: string): Promise<number> {
    const [counter] = await tx
      .select({ lastSeq: workspaceCounter.lastSeq })
      .from(workspaceCounter)
      .where(eq(workspaceCounter.workspaceId, workspaceId));
    if (!counter) throw new Error(`Pull: workspace ${workspaceId} has no workspace_counter row`);
    return counter.lastSeq;
  }

  /**
   * Steps 6 and 7: of every row with a change in `(after, lastSeq]` that the person may receive, the **last** change
   * in that window, in `seq` order.
   *
   * The last change of a row is taken over every change in the window, not only the ones that pass the filter: a row
   * under an issue that moved to a project the person can't see has a visible `upsert` before the move and an
   * invisible one after it. Its last visible change no longer describes the row, so comparing the row with it would
   * answer a false `inconsistent`, and sending the row would leak it. Such a row is sent as a `delete` instead: its id
   * is one the person was allowed to receive, and the row is gone from what they can see. (The issue's own `delete`
   * already takes it along on the client; the extra `delete` is a no-op there.)
   */
  private async incrementalChanges(
    tx: Transaction,
    actor: Actor,
    after: number,
    lastSeq: number,
  ): Promise<SyncChange[]> {
    if (after >= lastSeq) return [];
    const visible = scopeVisibleTo(actor.userId, {
      projectId: change.projectId,
      refProjectId: change.refProjectId,
      teamId: change.teamId,
      userId: change.userId,
    });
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
      select entity, entity_id, seq, op, project_id, ref_project_id, team_id, user_id, visible
      from (
        select
          ${change.entity} as entity, ${change.entityId} as entity_id, ${change.seq} as seq, ${change.op} as op,
          ${change.projectId} as project_id, ${change.refProjectId} as ref_project_id, ${change.teamId} as team_id,
          ${change.userId} as user_id,
          ${visible} as visible,
          bool_or(${visible}) over per_row as ever_visible,
          row_number() over (per_row order by ${change.seq} desc) as position
        from ${change}
        where ${change.workspaceId} = ${actor.workspaceId} and ${change.seq} > ${after} and ${change.seq} <= ${lastSeq}
        window per_row as (partition by ${change.entity}, ${change.entityId})
      ) as window_changes
      where position = 1 and ever_visible
      order by seq
    `);
    const last: LastChange[] = rows.map((row) => ({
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

    const upserts = new Map<SyncEntity, string[]>();
    for (const entry of last) {
      if (entry.visible && entry.op === 'upsert') {
        upserts.set(entry.entity, [...(upserts.get(entry.entity) ?? []), entry.entityId]);
      }
    }
    const current = new Map<SyncEntity, { rows: Map<string, unknown>; scopes: Map<string, ChangeScope> }>();
    for (const [entity, ids] of upserts) {
      current.set(entity, {
        rows: await readWireRows(tx, entity, ids),
        scopes: await currentScopesIn(tx, entity, actor.workspaceId, ids),
      });
    }

    return last.map((entry): SyncChange => {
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
  }
}
