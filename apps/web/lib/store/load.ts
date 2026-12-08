import { ENTITY_TABLES, getSyncState, type LocalDatabase, type QueueEntry, type SyncState } from '../local-db';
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
 * Reads the confirmed copy from the local database in one read transaction and puts it in the store, which becomes
 * `ready`. With `layersOf` (the sync engine's, which knows the mutators), the queue is read in the same transaction
 * and replayed on top in the same batch, so no one sees the confirmed copy without the person's pending changes.
 * Returns the cursor and held sets the loaded rows belong to.
 */
export async function loadStore(
  store: Store,
  db: LocalDatabase,
  layersOf?: (queue: QueueEntry[]) => OptimisticLayer[],
): Promise<SyncState> {
  const { rows, queue, state } = await db.transaction(
    'r',
    [...ENTITY_TABLES.map((entity) => db[entity]), db.queue, db.meta],
    async () => ({
      rows: await readConfirmedRows(db),
      queue: layersOf ? await db.queue.orderBy('seq').toArray() : [],
      state: await getSyncState(db),
    }),
  );
  const layers = layersOf ? layersOf(queue) : null;
  store.batch((tx) => {
    tx.replaceConfirmed(rows);
    if (layers) tx.replaceLayers(layers);
    tx.setStatus('ready');
  });
  return state;
}
