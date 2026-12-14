import { Dexie } from 'dexie';
import { listLocalDatabases } from './delete';

/** Pending queue entries of one database, read without this code's schema: whatever is on disk counts. */
async function pendingIn(name: string): Promise<number> {
  const db = new Dexie(name);
  try {
    await db.open();
    if (!db.tables.some((table) => table.name === 'queue')) return 0;
    return await db
      .table('queue')
      .filter((entry: { state?: unknown }) => entry.state !== 'applied')
      .count();
  } finally {
    db.close();
  }
}

/**
 * How many changes are still waiting to be sent, in every Thrustq database on this origin (sign-out deletes them
 * all). `applied` entries are on the server already. A database that can't be read counts nothing: the person is
 * warned about what is known.
 */
export async function countUnsentChanges(): Promise<number> {
  const databases = await listLocalDatabases();
  const counts = await Promise.all(databases.map(({ name }) => pendingIn(name).catch(() => 0)));
  return counts.reduce((sum, count) => sum + count, 0);
}
