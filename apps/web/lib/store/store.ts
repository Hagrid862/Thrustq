/**
 * The in-memory store: the confirmed copy loaded from the local database, the optimistic layers replayed on top, and
 * the visible rows (what the UI reads) with their indexes. Framework-free; React reads it through `hooks.tsx`.
 *
 * Everything changes in a `batch`: confirmed writes (a pull, a reset, the first load) and layer changes (a new
 * mutation, a removed or rejected one) are applied together, the visible rows are diffed once, and subscribers hear
 * about it once, so no one ever sees a pull without its rebase.
 */
import type { SyncEntity, SyncRow } from '@thrustq/shared';
import type { PullChanges } from '../local-db';
import { entityTopic, type GroupIndexName, Indexes, indexTopic, rowTopic, type UniqueIndexName } from './indexes';
import { applyPullToStore } from './pull';
import { type AnyRow, emptyTables, type ReadonlyTables, sameRow, type TableRows, tableOf } from './tables';
import { DELETED, type OptimisticLayer, type Overlay, overlayKeys, overlayValue, replayLayers } from './view';

/** `loading` until the local database has been read once. */
export type StoreStatus = 'loading' | 'ready';

export const STATUS_TOPIC = 'status';
export const PARTIAL_TOPIC = 'partial';

/** For the index topics of staged rows: the batch that follows tells every reader anyway. */
const UNHEARD = { add: () => {} };

/** Writes inside `Store.batch`. Nothing is visible to subscribers until the batch ends. */
export interface StoreTransaction {
  /** The confirmed copy as written so far in this batch. */
  readonly confirmed: ReadonlyTables;
  putConfirmed<E extends SyncEntity>(entity: E, row: SyncRow<E>): void;
  /** Removes one confirmed row. Takes nothing along: `applyPull` does the cascades. */
  deleteConfirmed(entity: SyncEntity, id: string): void;
  /** Replaces the whole confirmed copy: the first load, and a reset (`{}`). */
  replaceConfirmed(rows: TableRows): void;
  /** The same writes `applyPullChanges` makes to the local database: purge, then changes, with cascades. */
  applyPull(response: PullChanges): void;
  /** Queued mutations, applied on top of the current view in order. One already queued (same `id`) is skipped. */
  addLayers(layers: readonly OptimisticLayer[]): void;
  /** Mutations that left the queue (covered by a pull, rejected, dangling). The rest are replayed. */
  removeLayers(ids: Iterable<string>): void;
  /** The whole queue again, e.g. read from the local database at start. */
  replaceLayers(layers: readonly OptimisticLayer[]): void;
  /** Replays every layer again, e.g. after a layer learned its result (the issue `number` of a create). */
  rebase(): void;
  setStatus(status: StoreStatus): void;
  /** Says whether rows of the local database are still to come (`Store.partial`). */
  setPartial(partial: boolean): void;
}

export type BatchResult = {
  /** Layers whose mutator threw. They wrote nothing and stay queued; a later replay tries them again. */
  failedLayers: string[];
};

/** Someone reading a set of topics; `notify` runs once per batch that changed any of them. */
export type StoreSubscriber = { notify: () => void };

type BatchState = {
  touched: Map<SyncEntity, Set<string>>;
  confirmedChanged: boolean;
  rebase: boolean;
  appended: OptimisticLayer[];
  status: StoreStatus | null;
  partial: boolean | null;
};

function addKey(keys: Map<SyncEntity, Set<string>>, entity: SyncEntity, id: string): void {
  let ids = keys.get(entity);
  if (!ids) {
    ids = new Set();
    keys.set(entity, ids);
  }
  ids.add(id);
}

export class Store {
  /** Whose local copy this is (`loadStore`): the subscriber filter asks about this person. */
  viewerId: string | null = null;

  private readonly confirmedTables = emptyTables();
  private readonly visibleTables = emptyTables();
  private readonly indexes = new Indexes(this.visibleTables);
  private overlay: Overlay = new Map();
  private layers: OptimisticLayer[] = [];
  private currentStatus: StoreStatus = 'loading';
  private batching = false;
  private copyPartial = false;
  /** Rows were staged since the last batch: it tells every reader to look again. */
  private staged = false;
  private clock = 0;
  /**
   * Versions of the topics someone has read. Only those are counted: a topic no one read has no reader to tell, and
   * the first load touches every row. Never pruned: bounded by the data read in a session.
   */
  private readonly versions = new Map<string, number>();
  private readonly subscribers = new Map<string, Set<StoreSubscriber>>();
  private readonly allRows = new Map<SyncEntity, { version: number; rows: readonly AnyRow[] }>();

  get status(): StoreStatus {
    return this.currentStatus;
  }

  /**
   * `ready` but still being read (`loadStore`): the lists and boards are whole, comments, Activity and old IDs are not.
   */
  get partial(): boolean {
    return this.copyPartial;
  }

  /**
   * Rows read from the local database while the store is first filled (`loadStore`), a slice at a time, so that no
   * single task holds the whole copy. They go into the tables and indexes at once and nobody is told: the next batch
   * tells every reader to look again. A row that is already there stays as it is.
   */
  stage<E extends SyncEntity>(entity: E, rows: readonly SyncRow<E>[]): void {
    if (this.batching) throw new Error('Store rows are not staged inside a batch');
    const confirmed = tableOf(this.confirmedTables, entity);
    const visible = tableOf(this.visibleTables, entity);
    for (const row of rows as unknown as readonly AnyRow[]) {
      if (confirmed.has(row.id)) continue;
      confirmed.set(row.id, row);
      // A row a queued change wrote is settled by the batch that follows, which replays the queue.
      if (overlayValue(this.overlay, entity, row.id) !== undefined) continue;
      visible.set(row.id, row);
      this.indexes.update(entity, row.id, undefined, row, UNHEARD);
    }
    this.staged = true;
  }

  /** The confirmed copy: rows as the last pull left them. */
  get confirmed(): ReadonlyTables {
    return this.confirmedTables;
  }

  /** What the UI shows: the confirmed copy with the optimistic layers on top. */
  get visible(): ReadonlyTables {
    return this.visibleTables;
  }

  /** The `mutation_id`s of the layers, in replay order. */
  get layerIds(): string[] {
    return this.layers.map((layer) => layer.id);
  }

  /** A topic's version, changing with every batch that changes the topic. Reading it starts counting it. */
  version(topic: string): number {
    const version = this.versions.get(topic);
    if (version !== undefined) return version;
    this.versions.set(topic, 0);
    return 0;
  }

  /** A visible row. */
  row<E extends SyncEntity>(entity: E, id: string): SyncRow<E> | undefined {
    return this.visibleTables[entity].get(id) as SyncRow<E> | undefined;
  }

  /** Every visible row of an entity. The same array until one of them changes. */
  rows<E extends SyncEntity>(entity: E): readonly SyncRow<E>[] {
    const version = this.version(entityTopic(entity));
    const cached = this.allRows.get(entity);
    if (cached && cached.version === version) return cached.rows as unknown as readonly SyncRow<E>[];
    const rows = [...tableOf(this.visibleTables, entity).values()];
    this.allRows.set(entity, { version, rows });
    return rows as unknown as readonly SyncRow<E>[];
  }

  /** IDs of a group index, in the index's order. The same array until the group changes. */
  groupIds(index: GroupIndexName, key: string): readonly string[] {
    return this.indexes.groupIds(index, key, this.version(indexTopic(index, key)));
  }

  /** The row ID a unique index holds under `key`. */
  unique(index: UniqueIndexName, key: string): string | undefined {
    return this.indexes.unique(index, key);
  }

  /** Starts telling `subscriber` about changes to `topics`. */
  watch(subscriber: StoreSubscriber, topics: Iterable<string>): void {
    for (const topic of topics) {
      this.version(topic);
      let set = this.subscribers.get(topic);
      if (!set) {
        set = new Set();
        this.subscribers.set(topic, set);
      }
      set.add(subscriber);
    }
  }

  unwatch(subscriber: StoreSubscriber, topics: Iterable<string>): void {
    for (const topic of topics) {
      const set = this.subscribers.get(topic);
      set?.delete(subscriber);
      if (set?.size === 0) this.subscribers.delete(topic);
    }
  }

  /**
   * Runs `write` and publishes everything it did as one change. Synchronous; batches don't nest. If `write` throws,
   * what it wrote so far is still published (the store stays consistent), then the error is rethrown, carrying the
   * batch's `failedLayers`.
   */
  batch(write: (tx: StoreTransaction) => void): BatchResult {
    if (this.batching) throw new Error('Store batches do not nest');
    this.batching = true;
    const state: BatchState = {
      touched: new Map(),
      confirmedChanged: false,
      rebase: false,
      appended: [],
      status: null,
      partial: null,
    };
    try {
      write(this.transaction(state));
    } catch (error) {
      this.batching = false;
      const failedLayers = this.commit(state);
      if (error instanceof Error) Object.assign(error, { failedLayers });
      throw error;
    }
    this.batching = false;
    return { failedLayers: this.commit(state) };
  }

  private transaction(state: BatchState): StoreTransaction {
    const touch = (entity: SyncEntity, id: string) => addKey(state.touched, entity, id);
    const tx: StoreTransaction = {
      confirmed: this.confirmedTables,
      putConfirmed: (entity, row) => {
        tableOf(this.confirmedTables, entity).set(row.id, row as AnyRow);
        touch(entity, row.id);
        state.confirmedChanged = true;
      },
      deleteConfirmed: (entity, id) => {
        if (!tableOf(this.confirmedTables, entity).delete(id)) return;
        touch(entity, id);
        state.confirmedChanged = true;
      },
      replaceConfirmed: (rows) => {
        for (const entity of Object.keys(this.confirmedTables) as SyncEntity[]) {
          const table = tableOf(this.confirmedTables, entity);
          const kept = new Set<string>();
          for (const row of (rows[entity] ?? []) as Iterable<AnyRow>) {
            kept.add(row.id);
            const held = table.get(row.id);
            // A row that is as it was stays the object it was: the visible rows hold that one too, and a second copy
            // of every row would double what the store takes (#610).
            if (held && sameRow(held, row)) continue;
            table.set(row.id, row);
            touch(entity, row.id);
            state.confirmedChanged = true;
          }
          for (const id of table.keys()) {
            if (kept.has(id)) continue;
            table.delete(id);
            touch(entity, id);
            state.confirmedChanged = true;
          }
        }
      },
      applyPull: (response) => applyPullToStore(tx, response),
      addLayers: (layers) => {
        const queued = new Set(this.layers.map((layer) => layer.id));
        for (const layer of layers) {
          if (queued.has(layer.id)) continue;
          queued.add(layer.id);
          this.layers.push(layer);
          state.appended.push(layer);
        }
      },
      removeLayers: (ids) => {
        const removed = new Set(ids);
        const kept = this.layers.filter((layer) => !removed.has(layer.id));
        if (kept.length === this.layers.length) return;
        this.layers = kept;
        state.rebase = true;
      },
      replaceLayers: (layers) => {
        this.layers = [...layers];
        state.rebase = true;
      },
      rebase: () => {
        state.rebase = true;
      },
      setStatus: (status) => {
        state.status = status;
      },
      setPartial: (partial) => {
        state.partial = partial;
      },
    };
    return tx;
  }

  /** Replays layers as needed, diffs the touched rows, updates indexes and notifies. Returns the failed layers. */
  private commit(state: BatchState): string[] {
    const { touched } = state;
    const touch = (entity: SyncEntity, id: string) => addKey(touched, entity, id);
    let failed: string[] = [];
    if (state.rebase || (state.confirmedChanged && this.layers.length > 0)) {
      // Rebase: the overlay was computed on the old confirmed copy, so replay every layer on the new one.
      for (const [entity, id] of overlayKeys(this.overlay)) touch(entity, id);
      this.overlay = new Map();
      failed = replayLayers(this.confirmedTables, this.overlay, this.layers, touch);
    } else if (state.appended.length > 0) {
      failed = replayLayers(this.confirmedTables, this.overlay, state.appended, touch);
    }

    const changed = new Set<string>();
    for (const [entity, ids] of touched) {
      const visible = tableOf(this.visibleTables, entity);
      const confirmed = tableOf(this.confirmedTables, entity);
      for (const id of ids) {
        const optimistic = overlayValue(this.overlay, entity, id);
        const next = optimistic === DELETED ? undefined : (optimistic ?? confirmed.get(id));
        const previous = visible.get(id);
        if (previous === next || (previous && next && sameRow(previous, next))) continue;
        if (next) visible.set(id, next);
        else visible.delete(id);
        this.indexes.update(entity, id, previous, next, changed);
        changed.add(rowTopic(entity, id));
        changed.add(entityTopic(entity));
      }
    }
    if (state.status !== null && state.status !== this.currentStatus) {
      this.currentStatus = state.status;
      changed.add(STATUS_TOPIC);
    }
    if (state.partial !== null && state.partial !== this.copyPartial) {
      this.copyPartial = state.partial;
      changed.add(PARTIAL_TOPIC);
    }
    this.publish(this.staged ? this.versions.keys() : changed);
    this.staged = false;
    return failed;
  }

  private publish(changed: Iterable<string>): void {
    const version = ++this.clock;
    const notify = new Set<StoreSubscriber>();
    for (const topic of changed) {
      if (!this.versions.has(topic)) continue;
      this.versions.set(topic, version);
      for (const subscriber of this.subscribers.get(topic) ?? []) notify.add(subscriber);
    }
    for (const subscriber of notify) subscriber.notify();
  }
}
