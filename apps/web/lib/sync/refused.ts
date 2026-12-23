/**
 * A change the server keeps refusing (#678; sync-protocol.md, A refused change): which answer counts as one, what
 * discarding it takes with it, and the discard itself. Nothing is ever discarded without the person asking.
 */
import { ApiRequestError } from '../api/error';
import { type LocalDatabase, type QueueEntry, readQueue, removeMutations } from '../local-db';
import { anchorsOf, createdIds } from './dangling';

/**
 * Whether an error is the API's own `400` about what was sent in `mutations`, so that sending them one at a time can
 * name the change. `bad_request` is the body itself (not JSON, too large), which only the changes vary. A
 * `validation_failed` counts only when every issue points into an entry of `mutations`. Anything else (a `400` about
 * the request's own fields, a proxy's page, a `5xx`, a `429`, no answer) is never put on a change.
 */
export function refusesChange(error: unknown): boolean {
  if (!(error instanceof ApiRequestError) || error.status !== 400) return false;
  if (error.code === 'bad_request') return true;
  if (error.code !== 'validation_failed' || error.issues.length === 0) return false;
  return error.issues.every(({ path }) => path[0] === 'mutations' && typeof path[1] === 'number');
}

export type RefusedChange = {
  /** The change the server refuses. */
  entry: QueueEntry;
  /** What can't be sent without it, in queue order: discarded with it. */
  dependents: QueueEntry[];
  /** Waiting changes that are sent after the discard. */
  waiting: number;
};

export type DiscardPlan = RefusedChange & {
  /** Waiting changes that stay, with arguments that no longer count on the discarded ones. */
  rewritten: QueueEntry[];
};

const LABEL_MUTATIONS = new Set(['issue.add_label', 'issue.remove_label']);

/**
 * What discarding `mutationId` does to the queue, or `null` when it isn't waiting in it. A dependant is what the
 * dangling rule would drop for want of a row only the discarded changes create (an edit of an issue whose creation
 * was refused), or a use of a label they create. A new issue that only carried that label stays, without it. A later
 * description save of the same issue stays too, and is written against the version the discarded one was: one less for
 * each save before it that will not make a version, the discarded one and any that now changes nothing (it puts back
 * the text the discarded one was typed over). Never below the version the discarded one was written against: two tabs
 * can queue saves that share a base, and those count on fewer versions than there are saves.
 */
export function planDiscard(queue: readonly QueueEntry[], mutationId: string): DiscardPlan | null {
  const at = queue.findIndex((entry) => entry.mutation_id === mutationId && entry.state === 'pending');
  const root = queue[at];
  if (!root) return null;
  const lost = new Set(createdIds(root));
  const savedIssue = root.name === 'issue.set_description' ? root.args.issue_id : undefined;
  const savedVersion = root.args.base_version;
  const dependents: QueueEntry[] = [];
  const rewritten: QueueEntry[] = [];
  let waiting = 0;
  // The text the server has once the discarded save is gone, when known, and how many versions the later saves counted
  // on that will not be made.
  let serverText = typeof root.over === 'string' ? root.over : null;
  let unmade = 1;
  for (const entry of queue.slice(at + 1)) {
    if (entry.state !== 'pending') continue;
    const { args, name } = entry;
    const needs =
      anchorsOf(entry).some((anchor) => lost.has(anchor.id)) ||
      (LABEL_MUTATIONS.has(name) && typeof args.label_id === 'string' && lost.has(args.label_id));
    if (needs) {
      dependents.push(entry);
      for (const id of createdIds(entry)) lost.add(id);
      continue;
    }
    waiting++;
    const labels = args.label_ids;
    if (name === 'issue.create' && Array.isArray(labels) && labels.some((id) => lost.has(id as string))) {
      rewritten.push({ ...entry, args: { ...args, label_ids: labels.filter((id) => !lost.has(id as string)) } });
    } else if (
      name === 'issue.set_description' &&
      savedIssue !== undefined &&
      args.issue_id === savedIssue &&
      typeof savedVersion === 'number' &&
      typeof args.base_version === 'number' &&
      args.base_version > savedVersion
    ) {
      rewritten.push({ ...entry, args: { ...args, base_version: Math.max(savedVersion, args.base_version - unmade) } });
      if (args.description === serverText) unmade++;
      else serverText = args.description as string;
    }
  }
  return { entry: root, dependents, waiting, rewritten };
}

/** The refused change of a queue, with what discarding it would do, or `null`. */
export function refusedChangeOf(queue: readonly QueueEntry[]): RefusedChange | null {
  const refused = queue.find((entry) => entry.refused && entry.state === 'pending');
  const plan = refused && planDiscard(queue, refused.mutation_id);
  if (!plan) return null;
  const { entry, dependents, waiting } = plan;
  return { entry, dependents, waiting };
}

export type DiscardOutcome =
  /** Gone from the queue, the refused change and its dependants. */
  | { status: 'discarded'; mutationIds: string[] }
  /** It would take other changes with it than the person was told: nothing was discarded. */
  | { status: 'changed' }
  /** It isn't waiting or refused any more (discarded in another tab, or taken by the server after all). */
  | { status: 'gone' };

/**
 * Discards the refused change and its dependants in one transaction, only when they are exactly `told`: what the
 * person confirmed.
 */
export function discardRefused(
  db: LocalDatabase,
  mutationId: string,
  told: readonly string[],
): Promise<DiscardOutcome> {
  return db.transaction('rw', db.queue, async (): Promise<DiscardOutcome> => {
    const queue = await readQueue(db);
    if (!queue.some((entry) => entry.mutation_id === mutationId && entry.refused)) return { status: 'gone' };
    const plan = planDiscard(queue, mutationId);
    if (!plan) return { status: 'gone' };
    const mutationIds = [plan.entry, ...plan.dependents].map((entry) => entry.mutation_id);
    const same = mutationIds.length === told.length && mutationIds.every((id) => told.includes(id));
    if (!same) return { status: 'changed' };
    await removeMutations(db, mutationIds);
    if (plan.rewritten.length > 0) await db.queue.bulkPut(plan.rewritten);
    return { status: 'discarded', mutationIds };
  });
}
