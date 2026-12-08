import { ENTITY_TABLES, type LocalDatabase, type QueueEntry } from '../local-db';
import type { Store } from './store';
import type { TableRows } from './tables';
import type { OptimisticLayer } from './view';

/**
 * Reads the confirmed copy from the local database in one read transaction and puts it in the store, which becomes
 * `ready`. With `layersOf` (the sync engine's, which knows the mutators), the queue is read in the same transaction
 * and replayed on top in the same batch, so no one sees the confirmed copy without the person's pending changes.
 */
export async function loadStore(
  store: Store,
  db: LocalDatabase,
  layersOf?: (queue: QueueEntry[]) => OptimisticLayer[],
): Promise<void> {
  const { rows, queue } = await db.transaction(
    'r',
    [...ENTITY_TABLES.map((entity) => db[entity]), db.queue],
    async () => {
      const entries = await Promise.all(
        ENTITY_TABLES.map(async (entity) => [entity, await db[entity].toArray()] as const),
      );
      return {
        rows: Object.fromEntries(entries) as TableRows,
        queue: layersOf ? await db.queue.orderBy('seq').toArray() : [],
      };
    },
  );
  const layers = layersOf ? layersOf(queue) : null;
  store.batch((tx) => {
    tx.replaceConfirmed(rows);
    if (layers) tx.replaceLayers(layers);
    tx.setStatus('ready');
  });
}
