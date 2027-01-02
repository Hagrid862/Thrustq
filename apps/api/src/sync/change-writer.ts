import type { SyncChangeOp, SyncEntity } from '@thrustq/shared';
import { and, eq, inArray, lte, or, sql } from 'drizzle-orm';
import { isAnyUuid, type Transaction } from '../database/database.js';
import {
  activityEvent,
  activityEventRef,
  assignmentMarker,
  change,
  comment,
  issue,
  issueAlias,
  issueGithub,
  issueGitLink,
  issueLabel,
  issueRelation,
  issueReminder,
  issueSubscription,
  notification,
  project,
  reaction,
  workspaceCounter,
  writeTimeSoFar,
} from '../database/schema.js';
import {
  type ChangeTarget,
  changeTargetsOfRows,
  currentChangeTargets,
  type ScopeRows,
  scopeQuery,
} from './change-scope.js';

// The change writer (ADR 0002, data-model.md "Sync"): the only code that writes `change` and `workspace_counter`
// (`change-writer.spec.ts` checks it). Every write to a synced table calls it in the same transaction, after its own
// writes and locks: the counter is locked last (data-model.md, "Rules that span tables": lock order).
//
// The writer locks the counter **before** it reads the scope of an upsert (`reserve`). Another transaction that changes
// the scope of the same row (a move of its issue) writes its own change of the row under the same lock, so either it
// committed before the read, or its change gets the higher `seq`. The last change of a row therefore has the scope the
// row has, also when the two mutations lock no row in common (`notification.mark_all_read` beside `issue.move`).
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
 * How many rows one statement of the writer names. Postgres takes at most 65,535 bind parameters in a statement, and a
 * change row is at most ten of them; a move of a large issue writes tens of thousands of rows.
 */
const CHUNK = 5000;

function chunks<T>(all: readonly T[]): T[][] {
  return Array.from({ length: Math.ceil(all.length / CHUNK) }, (_, n) => all.slice(n * CHUNK, (n + 1) * CHUNK));
}

/** The change rows an upsert of these rows gets now, read in chunks. */
async function targetsOf(tx: Transaction, entity: SyncEntity, ids: readonly string[]): Promise<ChangeTarget[]> {
  const targets: ChangeTarget[][] = [];
  for (const chunk of chunks([...new Set(ids)])) targets.push(await currentChangeTargets(tx, entity, chunk));
  return targets.flat();
}

/** `seq` numbers already taken from a workspace's counter: `count` of them, ending at `lastSeq`. */
interface Reserved {
  readonly lastSeq: number;
  readonly count: number;
  /** The transaction's `writeTimeSoFar`, read with the counter so that it costs no statement of its own. */
  readonly writtenAt: string | null;
}

/**
 * Advances the counter of each row's workspace by one per row, which locks it until the transaction ends. The statement
 * takes only the workspaces and the number of rows from the query: the scopes are read after it, under the lock. It
 * locks the counters in id order, as `write` does: an `update` alone takes them in whatever order its plan reads them.
 */
async function reserve(tx: Transaction, entity: SyncEntity, ids: readonly string[]): Promise<Map<string, Reserved>> {
  const counted = sql`(
    select counter.workspace_id, tally.rows from ${workspaceCounter} as counter
    join (select scope.workspace_id, count(*)::int as rows from (${scopeQuery(entity)}) as scope
      where ${isAnyUuid(sql`scope.id`, ids)} group by scope.workspace_id) as tally using (workspace_id)
    order by counter.workspace_id
    for no key update of counter
  ) as counted`;
  const counters = await tx
    .update(workspaceCounter)
    .set({ lastSeq: sql`${workspaceCounter.lastSeq} + counted.rows` })
    .from(counted)
    .where(sql`${workspaceCounter.workspaceId} = counted.workspace_id`)
    .returning({
      workspaceId: workspaceCounter.workspaceId,
      lastSeq: workspaceCounter.lastSeq,
      count: sql<number>`counted.rows`,
      writtenAt: writeTimeSoFar,
    });
  return new Map(counters.map(({ workspaceId, ...reserved }) => [workspaceId, reserved]));
}

/** Takes the next `count` numbers of a workspace's counter, locking it until the transaction ends. */
async function advance(tx: Transaction, workspaceId: string, count: number): Promise<Reserved> {
  const [counter] = await tx
    .update(workspaceCounter)
    .set({ lastSeq: sql`${workspaceCounter.lastSeq} + ${count}` })
    .where(eq(workspaceCounter.workspaceId, workspaceId))
    .returning({ lastSeq: workspaceCounter.lastSeq, writtenAt: writeTimeSoFar });
  if (!counter) throw new Error(`Change writer: workspace ${workspaceId} has no workspace_counter row`);
  return { ...counter, count };
}

/**
 * Writes the entries, in order, with consecutive `seq` per workspace, taking the numbers now unless `reserved` has them.
 * Workspaces are locked in id order, so two transactions that write to the same workspaces (a `user` fan-out) can't
 * deadlock on the counters.
 */
async function write(tx: Transaction, entries: readonly Entry[], reserved?: Map<string, Reserved>): Promise<void> {
  const byWorkspace = new Map<string, Entry[]>();
  for (const entry of entries) {
    const group = byWorkspace.get(entry.target.workspaceId);
    if (group) group.push(entry);
    else byWorkspace.set(entry.target.workspaceId, [entry]);
  }
  for (const workspaceId of [...byWorkspace.keys()].sort()) {
    const group = byWorkspace.get(workspaceId) ?? [];
    const { lastSeq, count, writtenAt } = reserved?.get(workspaceId) ?? (await advance(tx, workspaceId, group.length));
    // Never a gap or a number used twice, whatever the reservation counted.
    if (count !== group.length) {
      throw new Error(`Change writer: reserved ${count} numbers for ${group.length} changes of ${workspaceId}`);
    }
    const first = lastSeq - count + 1;
    const rows = group.map(({ entity, op, target }, index) => ({
      // An Activity entry is never edited, so a change row with the entry's time records its writing, which is how the
      // webhooks tell it from a later change of the entry, such as a move's. So the rows of Activity take the
      // transaction's write time: the entries it wrote have it, and an older one has another. Decided here from the
      // entity alone, so no caller can leave it out. Without a write time, `now()` (the default) is right too.
      ...(entity === 'activity_event' && writtenAt !== null && { createdAt: sql`${writtenAt}` }),
      workspaceId,
      seq: first + index,
      entity,
      entityId: target.entityId,
      op,
      projectId: target.projectId,
      refProjectId: target.refProjectId,
      teamId: target.teamId,
      userId: target.userId,
    }));
    for (const chunk of chunks(rows)) await tx.insert(change).values(chunk);
  }
}

/** A row of an issue in the trash is recorded as deleted: it has left every local copy, and stays out. */
const entries = (entity: SyncEntity, op: SyncChangeOp, targets: readonly ChangeTarget[]): Entry[] =>
  targets.map((target) => ({ entity, op: target.gone ? 'delete' : op, target }));

/**
 * Records an `upsert` of each row, after the caller inserted or updated it. The scope is read from the current rows
 * (and their parents), so the call names only the rows. A `user` is written to every workspace the person is or was
 * a member of. Throws when a row doesn't exist.
 */
async function upsert<E extends SyncEntity>(tx: Transaction, entity: E, ids: string | readonly string[]) {
  const wanted = list(ids);
  if (wanted.length === 0) return;
  // A `user` has one change per workspace and no scope column, so nothing of it can be read too early.
  const reserved = entity === 'user' ? undefined : await reserve(tx, entity, wanted);
  await write(tx, entries(entity, 'upsert', await targetsOf(tx, entity, wanted)), reserved);
}

/**
 * Records an `upsert` of these users in one workspace only: for sending that workspace their rows again, unchanged.
 * `upsert` writes a `user` to each of their workspaces and locks every one of those counters, which a transaction that
 * already holds a counter must not do (they are locked in id order).
 */
async function usersResent(tx: Transaction, workspaceId: string, userIds: readonly string[]) {
  const targets = await targetsOf(tx, 'user', userIds);
  await write(
    tx,
    entries(
      'user',
      'upsert',
      targets.filter((target) => target.workspaceId === workspaceId),
    ),
  );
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

/** The ids of every synced row under an issue, by entity. */
async function rowsUnder(tx: Transaction, issueId: string) {
  const ids = async (query: Promise<{ id: string }[]>) => (await query).map((row) => row.id);
  return {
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
    reaction: await ids(
      tx.select({ id: reaction.id }).from(reaction).where(eq(reaction.issueId, issueId)).orderBy(reaction.id),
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
    issue_git_link: await ids(
      tx
        .select({ id: issueGitLink.id })
        .from(issueGitLink)
        .where(eq(issueGitLink.issueId, issueId))
        .orderBy(issueGitLink.id),
    ),
    issue_github: await ids(
      tx.select({ id: issueGithub.id }).from(issueGithub).where(eq(issueGithub.issueId, issueId)),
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
    issue_reminder: await ids(
      tx
        .select({ id: issueReminder.id })
        .from(issueReminder)
        .where(eq(issueReminder.issueId, issueId))
        .orderBy(issueReminder.id),
    ),
  } satisfies Partial<Record<SyncEntity, string[]>>;
}

/**
 * Records an issue move (data-model.md, "Sync scopes"), after the caller moved it: a `delete` of the issue under the
 * old project, then an `upsert` of the issue and of every row under it under the new one. A client that sees only the
 * old project drops the issue and its rows; one that sees both ends with the issue, because changes apply in `seq`
 * order. Old IDs (aliases in other projects) and the move's references carry `ref_project_id`.
 */
async function issueMoved(tx: Transaction, moved: { issueId: string; fromProjectId: string }) {
  const { issueId, fromProjectId } = moved;
  // Before anything is read: a relation's scope names the other issue's project, which a move of that issue changes.
  await tx
    .select({ workspaceId: workspaceCounter.workspaceId })
    .from(workspaceCounter)
    .innerJoin(project, eq(project.workspaceId, workspaceCounter.workspaceId))
    .where(eq(project.id, fromProjectId))
    .for('no key update', { of: workspaceCounter });
  const [current] = await tx.select({ projectId: issue.projectId }).from(issue).where(eq(issue.id, issueId));
  if (!current) throw new Error(`Change writer: issue ${issueId} does not exist`);
  if (current.projectId === fromProjectId) throw new Error(`Change writer: issue ${issueId} is still in that project`);

  const under = await rowsUnder(tx, issueId);

  const groups: Entry[][] = [
    entries('issue', 'delete', await changeTargetsOfRows(tx, 'issue', [{ id: issueId, projectId: fromProjectId }])),
    entries('issue', 'upsert', await targetsOf(tx, 'issue', [issueId])),
  ];
  for (const [entity, entityIds] of Object.entries(under) as [keyof typeof under, string[]][]) {
    groups.push(entries(entity, 'upsert', await targetsOf(tx, entity, entityIds)));
  }
  // `flat`, not `push(...group)`: a spread of a very large group overflows the stack.
  await write(tx, groups.flat());
}

/**
 * Records the issue and every row under it as they are now, after the caller moved it to the trash (`delete` changes,
 * so every local copy drops them) or took it out again (`upsert` changes, so they all come back).
 */
async function issueRows(tx: Transaction, issueId: string) {
  // Before anything is read, as in `issueMoved`: a relation's scope also depends on the other issue.
  await tx
    .select({ workspaceId: workspaceCounter.workspaceId })
    .from(workspaceCounter)
    .innerJoin(project, eq(project.workspaceId, workspaceCounter.workspaceId))
    .innerJoin(issue, eq(issue.projectId, project.id))
    .where(eq(issue.id, issueId))
    .for('no key update', { of: workspaceCounter });
  const groups: Entry[][] = [entries('issue', 'upsert', await targetsOf(tx, 'issue', [issueId]))];
  for (const [entity, entityIds] of Object.entries(await rowsUnder(tx, issueId)) as [SyncEntity, string[]][]) {
    groups.push(entries(entity, 'upsert', await targetsOf(tx, entity, entityIds)));
  }
  await write(tx, groups.flat());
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
export const changes = { upsert, usersResent, delete: remove, issueMoved, issueRows };

/** Creates the workspace's change counter. Workspace creation calls it in the transaction that inserts the workspace. */
export async function createWorkspaceCounter(tx: Transaction, workspaceId: string): Promise<void> {
  await tx.insert(workspaceCounter).values({ workspaceId });
}

/**
 * Deletes the workspace's changes up to `throughSeq` and raises `expired_seq` to it, in one transaction, so a pull
 * from an older cursor answers `reset` with `cursor_expired` instead of missing them (sync-protocol.md, decision 28).
 * The MVP keeps the whole log, so only the tests call it; a compaction job will. That job must keep each row's newest
 * change up to the watermark: the pull reads it to know whether a client may hold the row (decision 55). Takes the
 * counter row like a writer, so it waits for writers of the workspace and they for it.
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
