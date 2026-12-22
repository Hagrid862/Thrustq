import { Dexie } from 'dexie';
import { listLocalDatabases } from './delete';
import { journaledMutationIds } from './journal';

/**
 * What one database has and the server doesn't, read without this code's schema: whatever is on disk counts. That is
 * the pending queue entries and the description drafts (a text the server refused, kept nowhere else).
 */
async function unsentIn(name: string): Promise<number> {
  const db = new Dexie(name);
  try {
    await db.open();
    const has = (table: string) => db.tables.some((existing) => existing.name === table);
    const queue: { mutation_id?: unknown; state?: unknown }[] = has('queue') ? await db.table('queue').toArray() : [];
    const queued = new Set(queue.map((entry) => entry.mutation_id));
    // Also what a closed page left behind and no page has moved into the queue yet (`journal.ts`).
    const left = journaledMutationIds(name).filter((mutationId) => !queued.has(mutationId));
    const drafts = has('drafts') ? await db.table('drafts').count() : 0;
    return queue.filter((entry) => entry.state !== 'applied').length + left.length + drafts;
  } finally {
    db.close();
  }
}

/**
 * How many changes would be lost if every Thrustq database on this origin were deleted (sign-out does that):
 * what is still waiting to be sent, and the description drafts. `applied` entries are on the server already. A
 * database that can't be read counts nothing: the person is warned about what is known.
 */
export async function countUnsentChanges(): Promise<number> {
  const databases = await listLocalDatabases();
  const counts = await Promise.all(databases.map(({ name }) => unsentIn(name).catch(() => 0)));
  return counts.reduce((sum, count) => sum + count, 0);
}
