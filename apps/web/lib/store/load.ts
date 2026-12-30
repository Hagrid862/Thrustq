import type { SyncEntity, SyncRow } from '@thrustq/shared';
import { Dexie, type Table } from 'dexie';
import {
  ENTITY_TABLES,
  getSyncState,
  type LocalDatabase,
  parseLocalDatabaseName,
  type QueueEntry,
  type SyncState,
} from '../local-db';
import type { Store } from './store';
import type { TableRows } from './tables';
import type { OptimisticLayer } from './view';

/**
 * Every row of the confirmed copy. Call it inside a transaction that covers the entity tables, so the rows come from
 * one moment.
 */
export async function readConfirmedRows(db: LocalDatabase): Promise<TableRows> {
  const entries = await Promise.all(ENTITY_TABLES.map(async (entity) => [entity, await db[entity].toArray()] as const));
  return Object.fromEntries(entries) as TableRows;
}

/**
 * The tables no list or board needs, read once those are on screen: most of the rows of a large workspace. What shows
 * them asks `Store.partial` first.
 */
const LATER_TABLES: readonly SyncEntity[] = [
  'issue_alias',
  'comment',
  'reaction',
  'activity_event',
  'activity_event_ref',
];
const FIRST_TABLES = ENTITY_TABLES.filter((entity) => !LATER_TABLES.includes(entity));

/** Rows of one read: small enough that taking it from the database and into the store stays a short task. */
export const LOAD_SLICE = 10_000;

/** Stages every row of a table in the store, `LOAD_SLICE` at a time, in the order of the IDs. */
async function stageTable(store: Store, db: LocalDatabase, entity: SyncEntity): Promise<void> {
  const table = db[entity] as unknown as Table<SyncRow<typeof entity>, string>;
  let rows = await table.limit(LOAD_SLICE).toArray();
  for (;;) {
    store.stage(entity, rows);
    const last = rows.at(-1);
    if (rows.length < LOAD_SLICE || !last) return;
    rows = await table.where(':id').above(last.id).limit(LOAD_SLICE).toArray();
  }
}

/**
 * Reads the confirmed copy from the local database in one read transaction and puts it in the store, which becomes
 * `ready`. With `layersOf` (the sync engine's, which knows the mutators), the queue is read in the same transaction
 * and replayed on top in the same batch, so no one sees the confirmed copy without the person's pending changes.
 * Returns the cursor and held sets the loaded rows belong to, once every row is in.
 *
 * It takes two steps, both inside that transaction, so nothing is written to the database between them: the store is
 * `ready`, and `onShown` called, as soon as what lists and boards read is in; it is `partial` until the rest is.
 */
export async function loadStore(
  store: Store,
  db: LocalDatabase,
  layersOf?: (queue: QueueEntry[]) => OptimisticLayer[],
  onShown?: (state: SyncState) => void,
): Promise<SyncState> {
  store.viewerId = parseLocalDatabaseName(db.name)?.userId ?? null;
  return db.transaction('r', [...ENTITY_TABLES.map((entity) => db[entity]), db.queue, db.meta], async () => {
    const [queue, state] = await Promise.all([
      layersOf ? db.queue.orderBy('seq').toArray() : ([] as QueueEntry[]),
      getSyncState(db),
    ]);
    await Promise.all(FIRST_TABLES.map((entity) => stageTable(store, db, entity)));
    const layers = layersOf ? layersOf(queue) : null;
    // Outside the transaction: whoever reacts may read the database for itself.
    Dexie.ignoreTransaction(() => {
      store.batch((tx) => {
        if (layers) tx.replaceLayers(layers);
        tx.setStatus('ready');
        tx.setPartial(true);
      });
      onShown?.(state);
    });
    await Promise.all(LATER_TABLES.map((entity) => stageTable(store, db, entity)));
    Dexie.ignoreTransaction(() =>
      store.batch((tx) => {
        // A queued change to a comment found nothing to change in the first step.
        tx.rebase();
        tx.setPartial(false);
      }),
    );
    return state;
  });
}
