import { Dexie } from 'dexie';
import { listLocalDatabases } from './delete';
import { journaledMutationIds } from './journal';

/** Pending queue entries of one database, read without this code's schema: whatever is on disk counts. */
async function pendingIn(name: string): Promise<number> {
  const db = new Dexie(name);
  try {
    await db.open();
    const queue: { mutation_id?: unknown; state?: unknown }[] = db.tables.some((table) => table.name === 'queue')
      ? await db.table('queue').toArray()
      : [];
    const queued = new Set(queue.map((entry) => entry.mutation_id));
    // Also what a closed page left behind and no page has moved into the queue yet (`journal.ts`).
    const left = journaledMutationIds(name).filter((mutationId) => !queued.has(mutationId));
    return queue.filter((entry) => entry.state !== 'applied').length + left.length;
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
