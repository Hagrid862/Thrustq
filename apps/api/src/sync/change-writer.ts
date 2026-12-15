import type { SyncChangeOp, SyncEntity } from '@thrustq/shared';
import { and, eq, inArray, lte, or, sql } from 'drizzle-orm';
import type { Transaction } from '../database/database.js';
import {
  activityEvent,
  activityEventRef,
  assignmentMarker,
  change,
  comment,
  issue,
  issueAlias,
  issueLabel,
  issueRelation,
  issueSubscription,
  notification,
  workspaceCounter,
} from '../database/schema.js';
import { type ChangeTarget, changeTargetsOfRows, currentChangeTargets, type ScopeRows } from './change-scope.js';

// The change writer (ADR 0002, data-model.md "Sync"): the only code that writes `change` and `workspace_counter`
// (`change-writer.spec.ts` checks it). Every write to a synced table calls it in the same transaction, after its own
// writes and locks: the counter is locked last (data-model.md, "Rules that span tables": lock order).
//
// How `seq` stays in order and without gaps for a reader:
// - The first change of a transaction locks the workspace's `workspace_counter` row (the `update` takes the same row
//   lock as `SELECT … FOR UPDATE`) and the lock is held until commit or rollback. Another writer of the workspace
//   waits for it, so the transactions that write changes of one workspace commit one at a time, in `seq` order.
// - `seq` is the counter plus one, written in the same transaction, not a database sequence. A rolled-back
//   transaction takes its counter increment with it, and the next writer reuses those numbers: no gap.
// - So a reader's snapshot that shows `last_seq = N` shows every change `1..N` and none above it (sync-protocol.md,
//   "What the server does on pull", step 1).
// Writers run at the default READ COMMITTED (`Database.transaction`): a writer that waited for the lock then reads
// the committed counter. Under REPEATABLE READ it would fail with a serialization error instead.

/** Entities that take a `delete` through `changes.delete`. An issue is deleted only by a move (`changes.issueMoved`). */
export type DeletableEntity = Exclude<SyncEntity, 'issue' | 'user' | 'workspace'>;

interface Entry {
  readonly entity: SyncEntity;
  readonly op: SyncChangeOp;
  readonly target: ChangeTarget;
}

const list = (ids: string | readonly string[]): readonly string[] => (typeof ids === 'string' ? [ids] : ids);

/**
 * Writes the entries, in order, with consecutive `seq` per workspace. Workspaces are locked in id order, so two
 * transactions that write to the same workspaces (a `user` fan-out) can't deadlock on the counters.
 */
async function write(tx: Transaction, entries: readonly Entry[]): Promise<void> {
  const byWorkspace = new Map<string, Entry[]>();
  for (const entry of entries) {
    const { workspaceId } = entry.target;
    byWorkspace.set(workspaceId, [...(byWorkspace.get(workspaceId) ?? []), entry]);
  }
  for (const workspaceId of [...byWorkspace.keys()].sort()) {
    const group = byWorkspace.get(workspaceId) ?? [];
    const [counter] = await tx
      .update(workspaceCounter)
      .set({ lastSeq: sql`${workspaceCounter.lastSeq} + ${group.length}` })
      .where(eq(workspaceCounter.workspaceId, workspaceId))
      .returning({ lastSeq: workspaceCounter.lastSeq });
    if (!counter) throw new Error(`Change writer: workspace ${workspaceId} has no workspace_counter row`);
    const first = counter.lastSeq - group.length + 1;
    await tx.insert(change).values(
      group.map(({ entity, op, target }, index) => ({
        workspaceId,
        seq: first + index,
        entity,
        entityId: target.entityId,
        op,
        projectId: target.projectId,
        refProjectId: target.refProjectId,
        teamId: target.teamId,
        userId: target.userId,
      })),
    );
  }
}

const entries = (entity: SyncEntity, op: SyncChangeOp, targets: readonly ChangeTarget[]): Entry[] =>
  targets.map((target) => ({ entity, op, target }));

/**
 * Records an `upsert` of each row, after the caller inserted or updated it. The scope is read from the current rows
 * (and their parents), so the call names only the rows. A `user` is written to every workspace the person is or was
 * a member of. Throws when a row doesn't exist.
 */
async function upsert<E extends SyncEntity>(tx: Transaction, entity: E, ids: string | readonly string[]) {
  await write(tx, entries(entity, 'upsert', await currentChangeTargets(tx, entity, list(ids))));
}

/**
 * Records a `delete` of each row, after the caller deleted it: pass the rows `delete … returning()` gave. Their
 * parents must still exist (a comment's issue, a team member's team).
 */
async function remove<E extends DeletableEntity>(
  tx: Transaction,
  entity: E,
  rows: ScopeRows[E] | readonly ScopeRows[E][],
) {
  const all = (Array.isArray(rows) ? rows : [rows]) as readonly ScopeRows[E][];
  await write(tx, entries(entity, 'delete', await changeTargetsOfRows(tx, entity, all)));
}

/**
 * Records an issue move (data-model.md, "Sync scopes"), after the caller moved it: a `delete` of the issue under the
 * old project, then an `upsert` of the issue and of every row under it under the new one. A client that sees only the
 * old project drops the issue and its rows; one that sees both ends with the issue, because changes apply in `seq`
 * order. Old IDs (aliases in other projects) and the move's references carry `ref_project_id`.
 */
async function issueMoved(tx: Transaction, moved: { issueId: string; fromProjectId: string }) {
  const { issueId, fromProjectId } = moved;
  const [current] = await tx.select({ projectId: issue.projectId }).from(issue).where(eq(issue.id, issueId));
  if (!current) throw new Error(`Change writer: issue ${issueId} does not exist`);
  if (current.projectId === fromProjectId) throw new Error(`Change writer: issue ${issueId} is still in that project`);

  const ids = async (query: Promise<{ id: string }[]>) => (await query).map((row) => row.id);
  const under = {
    issue_alias: await ids(
      tx.select({ id: issueAlias.id }).from(issueAlias).where(eq(issueAlias.issueId, issueId)).orderBy(issueAlias.id),
    ),
    issue_label: await ids(
      tx.select({ id: issueLabel.id }).from(issueLabel).where(eq(issueLabel.issueId, issueId)).orderBy(issueLabel.id),
    ),
    // Either end: the row's scope names the project of both issues, so a move changes it on both sides.
    issue_relation: await ids(
      tx
        .select({ id: issueRelation.id })
        .from(issueRelation)
        .where(or(eq(issueRelation.issueId, issueId), eq(issueRelation.relatedIssueId, issueId)))
        .orderBy(issueRelation.id),
    ),
    comment: await ids(
      tx.select({ id: comment.id }).from(comment).where(eq(comment.issueId, issueId)).orderBy(comment.id),
    ),
    activity_event: await ids(
      tx
        .select({ id: activityEvent.id })
        .from(activityEvent)
        .where(eq(activityEvent.issueId, issueId))
        .orderBy(activityEvent.id),
    ),
    activity_event_ref: await ids(
      tx
        .select({ id: activityEventRef.id })
        .from(activityEventRef)
        .where(
          inArray(
            activityEventRef.activityEventId,
            tx.select({ id: activityEvent.id }).from(activityEvent).where(eq(activityEvent.issueId, issueId)),
          ),
        )
        .orderBy(activityEventRef.id),
    ),
    assignment_marker: await ids(
      tx
        .select({ id: assignmentMarker.id })
        .from(assignmentMarker)
        .where(eq(assignmentMarker.issueId, issueId))
        .orderBy(assignmentMarker.id),
    ),
    // The person's own rows about the issue: each follows the issue to its new project, so someone who can't see it
    // there has them purged and someone who can sees them (P8).
    notification: await ids(
      tx
        .select({ id: notification.id })
        .from(notification)
        .where(eq(notification.issueId, issueId))
        .orderBy(notification.id),
    ),
    issue_subscription: await ids(
      tx
        .select({ id: issueSubscription.id })
        .from(issueSubscription)
        .where(eq(issueSubscription.issueId, issueId))
        .orderBy(issueSubscription.id),
    ),
  } satisfies Partial<Record<SyncEntity, string[]>>;

  const all: Entry[] = [
    ...entries('issue', 'delete', await changeTargetsOfRows(tx, 'issue', [{ id: issueId, projectId: fromProjectId }])),
    ...entries('issue', 'upsert', await currentChangeTargets(tx, 'issue', [issueId])),
  ];
  for (const [entity, entityIds] of Object.entries(under) as [keyof typeof under, string[]][]) {
    all.push(...entries(entity, 'upsert', await currentChangeTargets(tx, entity, entityIds)));
  }
  await write(tx, all);
}

/**
 * The change writer. Call it inside the mutation's transaction, after the rows are written and every other lock is
 * taken:
 *
 * ```ts
 * await database.transaction(async (tx) => {
 *   const [row] = await tx.insert(comment).values(…).returning();
 *   await changes.upsert(tx, 'comment', row.id);
 * });
 * ```
 */
export const changes = { upsert, delete: remove, issueMoved };

/** Creates the workspace's change counter. Workspace creation calls it in the transaction that inserts the workspace. */
export async function createWorkspaceCounter(tx: Transaction, workspaceId: string): Promise<void> {
  await tx.insert(workspaceCounter).values({ workspaceId });
}

/**
 * Deletes the workspace's changes up to `throughSeq` and raises `expired_seq` to it, in one transaction, so a pull
 * from an older cursor answers `reset` with `cursor_expired` instead of missing them (sync-protocol.md, decision 28).
 * The MVP keeps the whole log, so only the tests call it; a compaction job will. Takes the counter row like a writer,
 * so it waits for writers of the workspace and they for it.
 */
export async function pruneChanges(tx: Transaction, workspaceId: string, throughSeq: number): Promise<void> {
  const [counter] = await tx
    .update(workspaceCounter)
    .set({
      expiredSeq: sql`greatest(${workspaceCounter.expiredSeq}, least(${throughSeq}, ${workspaceCounter.lastSeq}))`,
    })
    .where(eq(workspaceCounter.workspaceId, workspaceId))
    .returning({ expiredSeq: workspaceCounter.expiredSeq });
  if (!counter) throw new Error(`Change writer: workspace ${workspaceId} has no workspace_counter row`);
  await tx.delete(change).where(and(eq(change.workspaceId, workspaceId), lte(change.seq, counter.expiredSeq)));
}
