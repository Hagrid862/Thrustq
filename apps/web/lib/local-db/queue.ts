/**
 * The persistent mutation queue (sync-protocol.md, The queue): named mutations not yet confirmed, in the order the
 * person made them. Storage only; when to push, roll back or drop is the sync engine's (#166–#168).
 */
import { type MutationEnvelope, SYNC_LIMITS } from '@thrustq/shared';
import type { LocalDatabase, QueueEntry } from './schema';
import { readSyncMeta } from './sync-state';

/** Appends a mutation at the end of the queue, `pending`. A `mutation_id` already queued throws. */
export async function enqueueMutation(db: LocalDatabase, envelope: MutationEnvelope): Promise<QueueEntry> {
  const entry: Omit<QueueEntry, 'seq'> = {
    mutation_id: envelope.mutation_id,
    name: envelope.name,
    args: envelope.args,
    state: 'pending',
    result: null,
    error_count: 0,
    applied_mark: null,
  };
  const seq = await db.queue.add(entry as QueueEntry);
  return { ...entry, seq };
}

/** The whole queue in order, `applied` entries included: what a rebase replays. */
export function readQueue(db: LocalDatabase): Promise<QueueEntry[]> {
  return db.queue.orderBy('seq').toArray();
}

/** The next push: `pending` entries, oldest first, at most `limit` (100 by default). */
export function pendingMutations(
  db: LocalDatabase,
  limit: number = SYNC_LIMITS.mutationsPerPush,
): Promise<QueueEntry[]> {
  return db.queue
    .orderBy('seq')
    .filter((entry) => entry.state === 'pending')
    .limit(limit)
    .toArray();
}

/**
 * Stores an `applied` result. The entry stays, not sent again, until a pull sent after this moment is applied. A
 * mutation no longer in the queue is ignored; returns whether it was there.
 */
export async function markMutationApplied(
  db: LocalDatabase,
  mutationId: string,
  result: Record<string, unknown>,
): Promise<boolean> {
  return db.transaction('rw', db.queue, db.meta, async () => {
    const entry = await db.queue.get({ mutation_id: mutationId });
    if (!entry) return false;
    const meta = await readSyncMeta(db);
    const mark = meta.result_mark + 1;
    await db.meta.put({ ...meta, result_mark: mark });
    await db.queue.put({ ...entry, state: 'applied', result, applied_mark: mark, error_count: 0 });
    return true;
  });
}

/**
 * Counts an `error` result for a mutation and returns how many it has had in a row (`null` when it isn't queued).
 * The engine drops it at five.
 */
export async function recordMutationError(db: LocalDatabase, mutationId: string): Promise<number | null> {
  return db.transaction('rw', db.queue, async () => {
    const entry = await db.queue.get({ mutation_id: mutationId });
    if (!entry) return null;
    const count = entry.error_count + 1;
    await db.queue.put({ ...entry, error_count: count });
    return count;
  });
}

/** Removes entries (rejected, dropped as dangling, given up after errors). IDs not in the queue are ignored. */
export async function removeMutations(db: LocalDatabase, mutationIds: readonly string[]): Promise<void> {
  await db.queue.where('mutation_id').anyOf(mutationIds).delete();
}

/**
 * The count of `applied` results stored so far. Read it just before sending a pull and pass it to
 * `applyPullChanges` as `resultMarkAtSend`: entries applied by then are in that pull and leave the queue with it.
 */
export async function getResultMark(db: LocalDatabase): Promise<number> {
  return (await readSyncMeta(db)).result_mark;
}
