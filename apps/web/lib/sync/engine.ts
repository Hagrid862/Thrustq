/**
 * The web sync engine. `mutate` applies a named mutation optimistically with the shared mutator, stores it in the
 * persistent queue and pushes the queue in order (#166). `pull` brings the confirmed copy up to date: changes, purge
 * and bootstrap in one local transaction with the new cursor, then a rebase of the queue on top; `reset` and
 * `upgrade_required` as the protocol says (#167). `start` runs the loop: a round on start, on focus, when the tab
 * shows again or the connection comes back, a pull after each push and every 30 seconds while the tab is visible.
 *
 * Framework-free: the UI reads the store through its selectors and calls `mutate`. Rejection notices, the dangling
 * rule, connection state, sync status and retry with backoff are #168; they hook in through `onResults`, `onPush`,
 * `onPull` and the `inTransaction` step of `applyPullChanges`.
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
  type PullRequest,
  type PushRequest,
  parsePullResponse,
  pushResponseSchema,
  SYNC_LIMITS,
  SYNC_PROTOCOL_VERSION,
  type SyncView,
  uuid7Timestamp,
} from '@thrustq/shared';
import {
  applyPullChanges,
  enqueueMutation,
  getResultMark,
  getSyncState,
  type LocalDatabase,
  type PullChanges,
  pendingMutations,
  type QueueEntry,
  type RecordedPushResults,
  readQueue,
  recordPushResults,
  resetConfirmedCopy,
  type SyncState,
  uuid7,
} from '../local-db';
import { safeReportError } from '../report-error';
import { loadStore, readConfirmedRows } from '../store/load';
import type { Store } from '../store/store';
import type { TableRows } from '../store/tables';
import type { OptimisticLayer } from '../store/view';
import { browserEnvironment, type SyncEnvironment } from './environment';
import { browserLock, type SyncLock, syncLockName } from './lock';

/** Sends a push request and returns the response body. Throws when there is no `200` answer. */
export type PushSender = (request: PushRequest, signal: AbortSignal) => Promise<unknown>;

/** Sends a pull request and returns the response body. Throws when there is no `200` answer. */
export type PullSender = (request: PullRequest, signal: AbortSignal) => Promise<unknown>;

export type SyncEngineOptions = {
  db: LocalDatabase;
  store: Store;
  /** The person signed in: `creator_id` and `author_id` of optimistic rows. */
  userId: string;
  workspaceId: string;
  send: PushSender;
  sendPull: PullSender;
  /** Defaults to the Web Locks API across tabs. */
  lock?: SyncLock;
  /** Debounce of the push after a local change, in ms. `null`: only explicit `push()` calls push. */
  pushDelay?: number | null;
  /** The pull timer of a started loop, in ms: every 30 seconds while the tab is visible by default. */
  pullInterval?: number;
  /** Visibility and wake-ups of the started loop. Defaults to this tab's (`browserEnvironment`). */
  environment?: SyncEnvironment;
  /** The `mutation_id` of a new mutation. Defaults to a fresh `uuid7`; the shared vectors pass their own. */
  newMutationId?: () => string;
  /** After each push response is stored: the place for rejection notices and the dangling rule (#168). */
  onResults?: (recorded: RecordedPushResults) => void;
  /** After each `push()`, with how it ended: the seam for sync status and retry with backoff (#168). */
  onPush?: (outcome: PushOutcome) => void;
  /** After each `pull()`, with how it ended: the seam for sync status, retry with backoff and 401 handling (#168). */
  onPull?: (outcome: PullOutcome) => void;
  /**
   * The server no longer speaks this protocol version. Called at most once per engine, which then stops pushing and
   * pulling; the web reloads once (`reloadForUpgrade`).
   */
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

/** How a pull ended. A pull never rejects. */
export type PullOutcome =
  /** The response was applied and the queue rebased on it. `resets`: `reset` answers handled on the way. */
  | { status: 'pulled'; cursor: string; resets: number; removedMutationIds: string[] }
  /**
   * The answer belongs to a pull sent from another state: another pull was applied meanwhile (two tabs without a
   * shared lock, a late answer). Nothing was written.
   */
  | { status: 'stale' }
  /**
   * No usable answer (network, 5xx, 401, an invalid body) or a local failure. The local copy and cursor are as they
   * were; after a `reset` (`resets > 0`) the confirmed copy is already gone, as the protocol wants.
   */
  | { status: 'failed'; error: unknown; resets: number }
  | { status: 'upgrade_required' }
  /** `close()` was called, or an earlier answer was `upgrade_required`. */
  | { status: 'closed' };

/** What one `push()` has done so far, kept where its error handler can read it. */
type PushProgress = { batches: number; callbackError?: unknown };

const DEFAULT_PUSH_DELAY = 25;

/** Every 30 seconds while the tab is visible (ADR 0002, Seeing other people's changes). */
export const DEFAULT_PULL_INTERVAL = 30_000;

/** `reset` answers in a row one pull follows before it gives up: the follow-up pull has `cursor: null`. */
const MAX_RESETS = 2;

/** Room for the request around the envelopes. */
const REQUEST_OVERHEAD_BYTES = 1024;

const encoder = new TextEncoder();

/** The queue entry's result while its layer is replayed; it changes when the server answers. */
type LayerState = { result: Record<string, unknown> | null };

/**
 * A mutation applied to the store whose queue write may not be visible to a queue read yet. Kept until a rebuild
 * reads the queue after the write: `enqueuedAt` is the `epoch` when the write finished.
 */
type LocalLayer = { layer: OptimisticLayer; state: LayerState; enqueuedAt: number | null };

function sentSomething(outcome: PushOutcome): boolean {
  return outcome.status !== 'idle' && outcome.batches > 0;
}

/** The cursor and held sets as one comparable key. */
function stateKey(state: Pick<SyncState, 'cursor' | 'held'>): string {
  return JSON.stringify([state.cursor, [...state.held.teams].sort(), [...state.held.projects].sort()]);
}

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
  private readonly localLayers = new Map<string, LocalLayer>();
  private readonly environment: SyncEnvironment;
  private inFlight: Promise<PushOutcome> | null = null;
  private pushAgain = false;
  private pullInFlight: Promise<PullOutcome> | null = null;
  private pullAgain = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private pullTimer: ReturnType<typeof setInterval> | null = null;
  private stopWaking: (() => void) | null = null;
  private started = false;
  private closed = false;
  private upgradeRequired = false;
  /** Counts queue writes and queue reads, to order them (`LocalLayer`). */
  private epoch = 0;
  /** The cursor and held sets the store's confirmed copy belongs to; `null` before `load()`. */
  private storeState: string | null = null;

  constructor(options: SyncEngineOptions) {
    this.options = options;
    this.db = options.db;
    this.store = options.store;
    this.lock = options.lock ?? browserLock;
    this.lockName = syncLockName(options.db.name);
    this.environment = options.environment ?? browserEnvironment();
  }

  /**
   * Reads the confirmed copy and the queue into the store in one batch: the person's pending changes are visible
   * from the first frame, also after a reload or a tab closed mid-push. Sends nothing: what is pending goes with the
   * first round of `start()`, once the app knows who is signed in.
   */
  async load(): Promise<void> {
    const readAt = ++this.epoch;
    const state = await loadStore(this.store, this.db, (queue) => this.layersOf(queue, readAt));
    this.storeState = stateKey(state);
  }

  /**
   * Starts the loop: a round now (push what is pending, then pull), a round whenever the tab shows again, gets focus
   * or comes back online, a pull after each push that sent something, and a pull every `pullInterval` while the tab
   * is visible. Call it after `load()`: the store shows the local copy without waiting for the network.
   */
  start(): void {
    if (this.started || this.closed) return;
    this.started = true;
    this.stopWaking = this.environment.onWake(() => void this.round());
    this.pullTimer = setInterval(() => this.requestPull(), this.options.pullInterval ?? DEFAULT_PULL_INTERVAL);
    void this.round();
  }

  /** One sync round: push first when the queue is not empty, so the pull that follows contains it. */
  async round(): Promise<void> {
    const outcome = await this.push();
    // A push that sent something asks for its pull itself.
    if (!sentSomething(outcome)) this.requestPull();
  }

  /** A pull, if the loop is started and the tab is visible: no pull runs while the tab is hidden. */
  requestPull(): void {
    if (!this.started || this.closed || this.upgradeRequired) return;
    if (!this.environment.isVisible()) return;
    void this.pull();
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
    const mutationId = (this.options.newMutationId ?? uuid7)();
    const layer = this.layerOf({ mutation_id: mutationId, name, args: parsed, result: null });
    const local: LocalLayer | null = layer
      ? { layer, state: this.layerStates.get(mutationId) as LayerState, enqueuedAt: null }
      : null;
    if (local) {
      this.localLayers.set(mutationId, local);
      this.store.batch((tx) => tx.addLayers([local.layer]));
    }
    const settled = new Promise<MutationOutcome>((resolve) => this.waiters.set(mutationId, resolve));

    try {
      await enqueueMutation(this.db, { mutation_id: mutationId, name, args: parsed });
    } catch (error) {
      this.waiters.delete(mutationId);
      this.layerStates.delete(mutationId);
      this.localLayers.delete(mutationId);
      if (layer) this.store.batch((tx) => tx.removeLayers([mutationId]));
      throw error;
    }
    if (local) local.enqueuedAt = ++this.epoch;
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
    void run.then((outcome) => {
      this.notify(this.options.onPush, outcome);
      // The pull after a push brings its effect, and lets the `applied` entries leave the queue.
      if (sentSomething(outcome)) this.requestPull();
    });
    this.inFlight = run;
    return run;
  }

  /**
   * Brings the confirmed copy up to date under the sync lock (sync-protocol.md, What the client does with a pull):
   * purge, changes, the new cursor and held sets and the removal of covered `applied` entries in one local
   * transaction, then the store: the same writes in memory (or the whole copy again when another tab pulled since this
   * store was loaded), with the queue as stored now replayed on top. A `reset` deletes the confirmed copy at once,
   * keeps the queue, and pulls again with `cursor: null`. One pull at a time: a call while one runs returns it and
   * pulls once more after it. Never rejects.
   */
  pull(): Promise<PullOutcome> {
    if (this.pullInFlight) {
      this.pullAgain = true;
      return this.pullInFlight;
    }
    const run = this.withSyncLock(() => this.pullOnce())
      .catch((error: unknown): PullOutcome => ({ status: 'failed', error, resets: 0 }))
      .finally(() => {
        this.pullInFlight = null;
        if (this.pullAgain) {
          this.pullAgain = false;
          // The tab may have been hidden meanwhile: no pull runs while it is (decision 33).
          if (!this.closed && !this.upgradeRequired && this.environment.isVisible()) void this.pull();
        }
      });
    this.pullInFlight = run;
    void run.then((outcome) => this.notify(this.options.onPull, outcome));
    return run;
  }

  /**
   * Runs `run` holding this database's sync lock, shared by every tab: at most one push or pull is in flight (spec,
   * The local database). The pull loop of #167 sends its pulls through it.
   */
  withSyncLock<T>(run: () => Promise<T>): Promise<T> {
    return this.lock(this.lockName, run);
  }

  /**
   * Stops pushing and pulling: aborts a request in flight (its answer is not stored; the queue keeps the entries) and
   * stops the loop.
   */
  close(): void {
    this.closed = true;
    this.stopLoop();
    this.cancelScheduledPush();
    this.abort.abort();
  }

  private stopLoop(): void {
    this.stopWaking?.();
    this.stopWaking = null;
    if (this.pullTimer !== null) clearInterval(this.pullTimer);
    this.pullTimer = null;
  }

  /** Calls one of the outcome callbacks; what it throws goes to the global handler, not into the loop. */
  private notify<T>(callback: ((value: T) => void) | undefined, value: T): void {
    try {
      callback?.(value);
    } catch (error) {
      safeReportError(error);
    }
  }

  /** `upgrade_required`, from a push or a pull: stop syncing and tell the app, once. */
  private requireUpgrade(minProtocolVersion: number): void {
    if (this.upgradeRequired) return;
    this.upgradeRequired = true;
    this.stopLoop();
    this.cancelScheduledPush();
    this.notify(this.options.onUpgradeRequired, minProtocolVersion);
  }

  private async pullOnce(): Promise<PullOutcome> {
    for (let resets = 0; ; ) {
      if (this.closed || this.upgradeRequired) return { status: 'closed' };
      // Read under the lock, just before sending: what another tab applied meanwhile is in it.
      const state = await getSyncState(this.db);
      const resultMark = await getResultMark(this.db);
      const request: PullRequest = {
        protocol_version: SYNC_PROTOCOL_VERSION,
        workspace_id: this.options.workspaceId,
        cursor: state.cursor,
        held: state.cursor === null ? { teams: [], projects: [] } : state.held,
      };
      let response: ReturnType<typeof parsePullResponse>;
      try {
        response = parsePullResponse(await this.options.sendPull(request, this.abort.signal));
      } catch (error) {
        if (this.closed) return { status: 'closed' };
        return { status: 'failed', error, resets };
      }
      if (this.closed) return { status: 'closed' };

      if (response.type === 'upgrade_required') {
        this.requireUpgrade(response.min_protocol_version);
        return { status: 'upgrade_required' };
      }
      if (response.type === 'reset') {
        // Delete first: even if the follow-up pull fails, the device holds nothing the person may not see.
        await this.resetLocalCopy();
        resets++;
        if (resets >= MAX_RESETS) {
          return { status: 'failed', error: new Error(`The pull was reset ${resets} times in a row`), resets };
        }
        continue;
      }
      return this.applyPull(response, request, resultMark, resets);
    }
  }

  /** `reset`: the confirmed copy, cursor and held sets go, on disk and in the store; the queue stays and replays. */
  private async resetLocalCopy(): Promise<void> {
    await resetConfirmedCopy(this.db);
    this.storeState = stateKey({ cursor: null, held: { teams: [], projects: [] } });
    this.store.batch((tx) => tx.replaceConfirmed({}));
  }

  private async applyPull(
    response: PullChanges,
    sent: PullRequest,
    resultMarkAtSend: number,
    resets: number,
  ): Promise<PullOutcome> {
    // Another tab applied pulls since this store was filled: read the whole copy again instead of this delta.
    const reload = this.storeState !== stateKey(sent);
    const readAt = ++this.epoch;
    const applied = await applyPullChanges(this.db, response, {
      resultMarkAtSend,
      sentWith: sent,
      inTransaction: async (db) => ({
        queue: await readQueue(db),
        state: await getSyncState(db),
        rows: reload ? await readConfirmedRows(db) : null,
      }),
    });
    if (applied.stale || !applied.result) return { status: 'stale' };
    const { queue, state, rows }: { queue: QueueEntry[]; state: SyncState; rows: TableRows | null } = applied.result;
    // Rebase: the queue as stored now, so entries other tabs added or removed are replayed too.
    const layers = this.layersOf(queue, readAt);
    this.store.batch((tx) => {
      if (rows) tx.replaceConfirmed(rows);
      else tx.applyPull(response);
      tx.replaceLayers(layers);
    });
    this.storeState = stateKey(state);
    return { status: 'pulled', cursor: response.cursor, resets, removedMutationIds: applied.removedMutationIds };
  }

  /**
   * Layers for queue entries, in queue order, read at `readAt`. Online mutations have none. Mutations of this tab
   * whose queue write the read may have missed are kept at the end, in the order they were made.
   */
  private layersOf(queue: readonly QueueEntry[], readAt: number): OptimisticLayer[] {
    this.layerStates.clear();
    const layers = queue.flatMap((entry) => this.layerOf(entry) ?? []);
    const queued = new Set(queue.map((entry) => entry.mutation_id));
    for (const [mutationId, local] of this.localLayers) {
      // In the queue, or written before the read and gone since (pushed and pulled by another tab): stored truth wins.
      if (queued.has(mutationId) || (local.enqueuedAt !== null && local.enqueuedAt < readAt)) {
        this.localLayers.delete(mutationId);
        continue;
      }
      this.layerStates.set(mutationId, local.state);
      layers.push(local.layer);
    }
    return layers;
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
    if (this.closed || this.upgradeRequired || delay === null || this.timer !== null) return;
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
      if (this.upgradeRequired) return { status: 'upgrade_required', batches };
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
          this.requireUpgrade(response.min_protocol_version);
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
