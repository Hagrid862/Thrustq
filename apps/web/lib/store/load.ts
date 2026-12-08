import { ENTITY_TABLES, type LocalDatabase } from '../local-db';
import type { Store } from './store';
import type { TableRows } from './tables';

/**
 * Reads the confirmed copy from the local database in one read transaction and puts it in the store, which becomes
 * `ready`. The queue is replayed on top by the sync engine (#166), which knows the mutators.
 */
export async function loadStore(store: Store, db: LocalDatabase): Promise<void> {
  const rows = await db.transaction(
    'r',
    ENTITY_TABLES.map((entity) => db[entity]),
    async () =>
      Object.fromEntries(
        await Promise.all(ENTITY_TABLES.map(async (entity) => [entity, await db[entity].toArray()] as const)),
      ) as TableRows,
  );
  store.batch((tx) => {
    tx.replaceConfirmed(rows);
    tx.setStatus('ready');
  });
}
