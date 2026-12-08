/**
 * The web sync engine, part one (#166): `mutate` applies a named mutation optimistically with the shared mutator,
 * stores it in the persistent queue and pushes the queue in order. Framework-free: the UI reads the store through its
 * selectors and calls `mutate`. Pull, rebase after a pull, bootstrap and reset are #167; rejection notices, the
 * dangling rule, connection state and retry with backoff are #168. Both hook in through `withSyncLock` and the
 * callbacks below.
 */
import {
  type MutationArgs,
  type MutationDefinition,
  type MutationName,
  type MutationResultEntry,
  type MutatorContext,
  mutationRegistry,
  type OfflineMutationName,
  optimisticMutators,
  type PushRequest,
  pushResponseSchema,
  SYNC_LIMITS,
  SYNC_PROTOCOL_VERSION,
  type SyncView,
  uuid7Timestamp,
} from '@thrustq/shared';
import {
  enqueueMutation,
  getSyncState,
  type LocalDatabase,
  pendingMutations,
  type QueueEntry,
  type RecordedPushResults,
  recordPushResults,
  uuid7,
} from '../local-db';
import { safeReportError } from '../report-error';
import { loadStore } from '../store/load';
import type { Store } from '../store/store';
import type { OptimisticLayer } from '../store/view';
import { browserLock, type SyncLock, syncLockName } from './lock';

/** Sends a push request and returns the response body. Throws when there is no `200` answer. */
export type PushSender = (request: PushRequest, signal: AbortSignal) => Promise<unknown>;

export type SyncEngineOptions = {
  db: LocalDatabase;
  store: Store;
  /** The person signed in: `creator_id` and `author_id` of optimistic rows. */
  userId: string;
  workspaceId: string;
  send: PushSender;
  /** Defaults to the Web Locks API across tabs. */
  lock?: SyncLock;
  /** Debounce of the push after a local change, in ms. `null`: only explicit `push()` calls push. */
  pushDelay?: number | null;
  /** After each push response is stored: the place for rejection notices and the dangling rule (#168). */
  onResults?: (recorded: RecordedPushResults) => void;
  /** The server no longer speaks this protocol version: reload once (#167). */
  onUpgradeRequired?: (minProtocolVersion: number) => void;
};

/** How a mutation ended, as far as this tab saw it. */
export type MutationOutcome =
  | { status: 'applied'; result: Record<string, unknown> }
  | Omit<Extract<MutationResultEntry, { status: 'rejected' }>, 'mutation_id'>
  | { status: 'dropped' };

export type MutationHandle = {
  mutationId: string;
  /**
   * Resolves when this tab stores the mutation's final result. Never rejects; doesn't resolve if the tab closes or
   * another tab pushes it first. For online mutations, whose effect the UI waits for.
   */
  settled: Promise<MutationOutcome>;
};

type PushStatus =
  /** Nothing was pending. */
  | { status: 'idle' }
  /** Every pending entry got a final result. */
  | { status: 'pushed'; batches: number }
  /** A mutation got an `error` result: it stays at the head of the queue. Push again with backoff (#168). */
  | { status: 'retry'; batches: number }
  /** No usable answer (network, 5xx, 401, an invalid body). The queue is as it was; push again later. */
  | { status: 'failed'; batches: number; error: unknown }
  | { status: 'upgrade_required'; batches: number }
  /** `close()` was called. */
  | { status: 'closed'; batches: number };

export type PushOutcome = PushStatus & {
  /** What `onResults` threw first. The results were stored all the same, so `status` is not affected. */
  callbackError?: unknown;
};

/** What one `push()` has done so far, kept where its error handler can read it. */
type PushProgress = { batches: number; callbackError?: unknown };

const DEFAULT_PUSH_DELAY = 25;

/** Room for the request around the envelopes. */
const REQUEST_OVERHEAD_BYTES = 1024;

const encoder = new TextEncoder();

/** The queue entry's result while its layer is replayed; it changes when the server answers. */
type LayerState = { result: Record<string, unknown> | null };

function isOffline(definition: MutationDefinition | undefined): definition is MutationDefinition & { online: false } {
  return definition !== undefined && !definition.online;
}

/** Oldest first, at most 100 entries and `SYNC_LIMITS.pushBytes`, but always at least one. */
function takeBatch(entries: readonly QueueEntry[]): QueueEntry[] {
  const batch: QueueEntry[] = [];
  let bytes = REQUEST_OVERHEAD_BYTES;
  for (const entry of entries) {
    const { mutation_id, name, args } = entry;
    bytes += encoder.encode(JSON.stringify({ mutation_id, name, args })).length + 1;
    if (batch.length > 0 && bytes > SYNC_LIMITS.pushBytes) break;
    batch.push(entry);
  }
  return batch;
}

export class SyncEngine {
  private readonly db: LocalDatabase;
  private readonly store: Store;
  private readonly options: SyncEngineOptions;
  private readonly lock: SyncLock;
  private readonly lockName: string;
  private readonly layerStates = new Map<string, LayerState>();
  private readonly waiters = new Map<string, (outcome: MutationOutcome) => void>();
  private readonly abort = new AbortController();
  private inFlight: Promise<PushOutcome> | null = null;
  private pushAgain = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private closed = false;

  constructor(options: SyncEngineOptions) {
    this.options = options;
    this.db = options.db;
    this.store = options.store;
    this.lock = options.lock ?? browserLock;
    this.lockName = syncLockName(options.db.name);
  }

  /**
   * Reads the confirmed copy and the queue into the store in one batch: the person's pending changes are visible
   * from the first frame, also after a reload or a tab closed mid-push. Then pushes what is pending.
   */
  async load(): Promise<void> {
    await loadStore(this.store, this.db, (queue) => this.layersOf(queue));
    this.schedulePush();
  }

  /**
   * Validates the arguments with the shared schema (a `ZodError` for bad ones: a bug in the caller), applies an
   * offline mutation to the store at once, before the first `await`, then stores it in the queue and schedules a
   * push. An online mutation is only queued: its effect arrives with the pull after its result. If the queue write
   * fails, the optimistic change is rolled back and the error rethrown.
   */
  async mutate<N extends MutationName>(name: N, args: MutationArgs<N>): Promise<MutationHandle> {
    if (this.closed) throw new Error('The sync engine is closed');
    const definition: MutationDefinition | undefined = mutationRegistry.get(name);
    if (!definition) throw new Error(`Unknown mutation "${name}"`);
    const parsed = definition.args.parse(args) as Record<string, unknown>;
    const mutationId = uuid7();
    const layer = this.layerOf({ mutation_id: mutationId, name, args: parsed, result: null });
    if (layer) this.store.batch((tx) => tx.addLayers([layer]));
    const settled = new Promise<MutationOutcome>((resolve) => this.waiters.set(mutationId, resolve));

    try {
      await enqueueMutation(this.db, { mutation_id: mutationId, name, args: parsed });
    } catch (error) {
      this.waiters.delete(mutationId);
      this.layerStates.delete(mutationId);
      if (layer) this.store.batch((tx) => tx.removeLayers([mutationId]));
      throw error;
    }
    this.schedulePush();
    return { mutationId, settled };
  }

  /**
   * Pushes every pending entry, oldest first, in batches, under the sync lock. One push at a time: a call while one
   * runs returns it and pushes once more after it, for entries queued meanwhile. Never rejects.
   */
  push(): Promise<PushOutcome> {
    this.cancelScheduledPush();
    if (this.inFlight) {
      this.pushAgain = true;
      return this.inFlight;
    }
    const progress: PushProgress = { batches: 0 };
    const run = this.withSyncLock(() => this.pushPending(progress))
      // A local failure (the database closed, storage full) is a failed push too: nothing was stored, push again.
      .catch((error: unknown): PushOutcome => ({ status: 'failed', batches: progress.batches, error }))
      .then((outcome): PushOutcome => {
        const { callbackError } = progress;
        return callbackError === undefined ? outcome : { ...outcome, callbackError };
      })
      .finally(() => {
        this.inFlight = null;
        if (this.pushAgain) {
          this.pushAgain = false;
          this.schedulePush();
        }
      });
    this.inFlight = run;
    return run;
  }

  /**
   * Runs `run` holding this database's sync lock, shared by every tab: at most one push or pull is in flight (spec,
   * The local database). The pull loop of #167 sends its pulls through it.
   */
  withSyncLock<T>(run: () => Promise<T>): Promise<T> {
    return this.lock(this.lockName, run);
  }

  /** Stops pushing: aborts a request in flight (its results are not stored; the queue keeps the entries). */
  close(): void {
    this.closed = true;
    this.cancelScheduledPush();
    this.abort.abort();
  }

  /** Layers for queue entries, in queue order. Online mutations have none. */
  private layersOf(queue: readonly QueueEntry[]): OptimisticLayer[] {
    this.layerStates.clear();
    return queue.flatMap((entry) => this.layerOf(entry) ?? []);
  }

  /** The store layer of a queue entry: its mutator with its arguments, re-checked, and its result once known. */
  private layerOf(entry: Pick<QueueEntry, 'mutation_id' | 'name' | 'args' | 'result'>): OptimisticLayer | null {
    const definition: MutationDefinition | undefined = mutationRegistry.get(entry.name);
    if (!isOffline(definition)) return null;
    // An entry from an older version may not match today's schema: the server will reject it, show nothing.
    const parsed = definition.args.safeParse(entry.args);
    if (!parsed.success) return null;
    const name = definition.name as OfflineMutationName;
    const mutator = optimisticMutators[name] as (view: SyncView, args: unknown, context: MutatorContext) => void;
    const state: LayerState = { result: entry.result };
    this.layerStates.set(entry.mutation_id, state);
    const base = {
      userId: this.options.userId,
      workspaceId: this.options.workspaceId,
      mutationId: entry.mutation_id,
      at: uuid7Timestamp(entry.mutation_id),
    };
    return {
      id: entry.mutation_id,
      apply: (view) => mutator(view, parsed.data, { ...base, result: state.result as MutatorContext['result'] }),
    };
  }

  private schedulePush(): void {
    const delay = this.options.pushDelay === undefined ? DEFAULT_PUSH_DELAY : this.options.pushDelay;
    if (this.closed || delay === null || this.timer !== null) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.push();
    }, delay);
  }

  private cancelScheduledPush(): void {
    if (this.timer === null) return;
    clearTimeout(this.timer);
    this.timer = null;
  }

  private async pushPending(progress: PushProgress): Promise<PushOutcome> {
    for (;;) {
      const { batches } = progress;
      if (this.closed) return { status: 'closed', batches };
      // Read under the lock: entries another tab pushed meanwhile are `applied` by now and not sent again.
      const entries = takeBatch(await pendingMutations(this.db));
      if (entries.length === 0) return batches === 0 ? { status: 'idle' } : { status: 'pushed', batches };

      const { clientId } = await getSyncState(this.db);
      const request: PushRequest = {
        protocol_version: SYNC_PROTOCOL_VERSION,
        workspace_id: this.options.workspaceId,
        client_id: clientId,
        mutations: entries.map(({ mutation_id, name, args }) => ({ mutation_id, name, args })),
      };
      let results: MutationResultEntry[];
      try {
        const response = pushResponseSchema.parse(await this.options.send(request, this.abort.signal));
        if (this.closed) return { status: 'closed', batches };
        if (response.type === 'upgrade_required') {
          this.options.onUpgradeRequired?.(response.min_protocol_version);
          return { status: 'upgrade_required', batches };
        }
        results = response.results;
        // `results[i]` belongs to `mutations[i]` (spec, Batch semantics). Anything else is not this request's answer.
        // No result at all records nothing: the loop would send the same batch again at once, without end.
        if (results.length === 0) throw new Error('The push answered no results');
        if (results.length > entries.length || results.some((r, i) => r.mutation_id !== entries[i]?.mutation_id)) {
          throw new Error('The push results do not match the mutations sent');
        }
      } catch (error) {
        if (this.closed) return { status: 'closed', batches };
        return { status: 'failed', batches, error };
      }

      const recorded = await recordPushResults(this.db, results);
      progress.batches++;
      this.applyRecorded(recorded);
      try {
        this.options.onResults?.(recorded);
      } catch (error) {
        progress.callbackError ??= error;
        // Also to the global handler: nobody reads the outcome of a scheduled push.
        safeReportError(error);
      }
      if (recorded.errored.length > 0) return { status: 'retry', batches: progress.batches };
    }
  }

  /** Brings the store in line with stored results: applied results replayed, rejected and dropped entries removed. */
  private applyRecorded(recorded: RecordedPushResults): void {
    let rebase = false;
    for (const entry of recorded.applied) {
      const state = this.layerStates.get(entry.mutation_id);
      if (state && entry.result && Object.keys(entry.result).length > 0) {
        state.result = entry.result;
        rebase = true;
      }
      this.settle(entry.mutation_id, { status: 'applied', result: entry.result ?? {} });
    }
    const removed: string[] = [];
    for (const { entry, result } of recorded.rejected) {
      removed.push(entry.mutation_id);
      const { mutation_id: _, ...outcome } = result;
      this.settle(entry.mutation_id, outcome);
    }
    for (const entry of recorded.dropped) {
      removed.push(entry.mutation_id);
      this.settle(entry.mutation_id, { status: 'dropped' });
    }
    for (const id of removed) this.layerStates.delete(id);
    if (!rebase && removed.length === 0) return;
    this.store.batch((tx) => {
      if (removed.length > 0) tx.removeLayers(removed);
      if (rebase) tx.rebase();
    });
  }

  private settle(mutationId: string, outcome: MutationOutcome): void {
    const resolve = this.waiters.get(mutationId);
    if (!resolve) return;
    this.waiters.delete(mutationId);
    resolve(outcome);
  }
}
