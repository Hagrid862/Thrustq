/**
 * The persistent mutation queue (sync-protocol.md, The queue): named mutations not yet confirmed, in the order the
 * person made them. Storage only; when to push, roll back or drop is the sync engine's (#166–#168).
 */
import { type MutationResultEntry, SYNC_LIMITS } from '@thrustq/shared';
import { descriptionSaveOf, refusedDraft } from './drafts';
import type { DescriptionDraft, LocalDatabase, QueuedMutation, QueueEntry } from './schema';
import { readSyncMeta } from './sync-state';

/** Appends a mutation at the end of the queue, `pending`. A `mutation_id` already queued throws. */
export async function enqueueMutation(db: LocalDatabase, envelope: QueuedMutation): Promise<QueueEntry> {
  const entry: Omit<QueueEntry, 'seq'> = {
    mutation_id: envelope.mutation_id,
    name: envelope.name,
    args: envelope.args,
    ...(envelope.over !== undefined && { over: envelope.over }),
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

/** Marks the entry the server refuses (`QueueEntry.refused`). One no longer in the queue is ignored. */
export async function markMutationRefused(db: LocalDatabase, mutationId: string): Promise<void> {
  await db.queue.where('mutation_id').equals(mutationId).modify({ refused: true });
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

/** `error` results in a row after which a mutation is dropped (spec, What the client does with push results). */
export const MAX_ERROR_RESULTS = 5;

/** What `recordPushResults` did, per result. Entries are as they were before the results, with `seq`. */
export type RecordedPushResults = {
  /** Now `applied`, with their result: confirmed, kept until a pull covers them. */
  applied: QueueEntry[];
  /** Removed: final rejections. Rolling back, the dangling rule and the notice are the engine's (#168). */
  rejected: { entry: QueueEntry; result: Extract<MutationResultEntry, { status: 'rejected' }> }[];
  /** Kept `pending` with one more error; push again with backoff. */
  errored: { entry: QueueEntry; count: number }[];
  /** Removed after `MAX_ERROR_RESULTS` errors in a row: never applied, so safe to drop. */
  dropped: QueueEntry[];
  /** `mutation_id`s not in the queue any more (dropped meanwhile, or handled by another tab): ignored. */
  ignored: string[];
  /**
   * The drafts written for refused description saves (`description_conflict`), in the same transaction that removed
   * the entries: a refused text is never in neither the queue nor a draft.
   */
  drafts: DescriptionDraft[];
};

/**
 * Stores the results of one push in one transaction, in their order: `applied` (also the stored result of a replay)
 * marks the entry applied; `rejected` removes it (a refused description save leaves its text as a draft in the same transaction); `error` counts it, removing it at `MAX_ERROR_RESULTS`. An entry
 * already `applied` keeps its first result: a duplicated answer changes nothing. If the transaction fails, nothing
 * is written and the same mutations are sent again, which the server answers from its stored results.
 */
export async function recordPushResults(
  db: LocalDatabase,
  results: readonly MutationResultEntry[],
): Promise<RecordedPushResults> {
  return db.transaction('rw', db.queue, db.meta, db.drafts, async () => {
    const recorded: RecordedPushResults = {
      applied: [],
      rejected: [],
      errored: [],
      dropped: [],
      ignored: [],
      drafts: [],
    };
    let meta = await readSyncMeta(db);
    for (const result of results) {
      const entry = await db.queue.get({ mutation_id: result.mutation_id });
      if (!entry || entry.state === 'applied') {
        recorded.ignored.push(result.mutation_id);
        continue;
      }
      // A result of any kind: the server took the change, so it is not refused any more.
      const { refused: _, ...taken } = entry;
      if (result.status === 'applied') {
        meta = { ...meta, result_mark: meta.result_mark + 1 };
        const applied: QueueEntry = {
          ...taken,
          state: 'applied',
          result: result.result,
          applied_mark: meta.result_mark,
          error_count: 0,
        };
        await db.queue.put(applied);
        recorded.applied.push(applied);
      } else if (result.status === 'rejected') {
        await db.queue.delete(entry.seq);
        recorded.rejected.push({ entry, result });
        const save = result.code === 'description_conflict' ? descriptionSaveOf(entry) : null;
        if (save) {
          const draft = refusedDraft(save, result.details?.current_version ?? null, await db.drafts.get(save.issueId));
          await db.drafts.put(draft);
          recorded.drafts.push(draft);
        }
      } else {
        const count = entry.error_count + 1;
        if (count >= MAX_ERROR_RESULTS) {
          await db.queue.delete(entry.seq);
          recorded.dropped.push(entry);
        } else {
          await db.queue.put({ ...taken, error_count: count });
          recorded.errored.push({ entry, count });
        }
      }
    }
    await db.meta.put(meta);
    return recorded;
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
