import { Dexie } from 'dexie';
import { type LocalDatabaseRef, listLocalDatabases } from './delete';
import { journaledMutationIds } from './journal';

/** Reads one database without this code's schema: whatever is on disk counts. */
async function readOnDisk<T>(
  name: string,
  read: (db: Dexie, has: (table: string) => boolean) => Promise<T>,
): Promise<T> {
  const db = new Dexie(name);
  try {
    await db.open();
    return await read(db, (table) => db.tables.some((existing) => existing.name === table));
  } finally {
    db.close();
  }
}

/** The description drafts of one database: a text the server refused, kept nowhere else. */
const draftsIn = (name: string) =>
  readOnDisk(name, async (db, has) => (has('drafts') ? db.table('drafts').count() : 0));

/** What one database has and the server doesn't: the pending queue entries and the description drafts. */
async function unsentIn(name: string): Promise<number> {
  const pending = await readOnDisk(name, async (db, has) => {
    const queue: { mutation_id?: unknown; state?: unknown }[] = has('queue') ? await db.table('queue').toArray() : [];
    const queued = new Set(queue.map((entry) => entry.mutation_id));
    // Also what a closed page left behind and no page has moved into the queue yet (`journal.ts`).
    const left = journaledMutationIds(name).filter((mutationId) => !queued.has(mutationId));
    return queue.filter((entry) => entry.state !== 'applied').length + left.length;
  });
  return pending + (await draftsIn(name));
}

/**
 * How many changes would be lost if every Thrustq database on this origin were deleted (sign-out does that):
 * what is still waiting to be sent, and the description drafts. `applied` entries are on the server already. A
 * database that can't be read counts nothing: the person is warned about what is known. With `only`, the databases it
 * returns `true` for.
 */
export async function countUnsentChanges(only?: (database: LocalDatabaseRef) => boolean): Promise<number> {
  const all = await listLocalDatabases();
  const databases = only ? all.filter(only) : all;
  const counts = await Promise.all(databases.map(({ name }) => unsentIn(name).catch(() => 0)));
  return counts.reduce((sum, count) => sum + count, 0);
}

/** How many description drafts are among `countUnsentChanges`: the sign-out dialog names them apart. */
export async function countUnsentDrafts(): Promise<number> {
  const databases = await listLocalDatabases();
  const counts = await Promise.all(databases.map(({ name }) => draftsIn(name).catch(() => 0)));
  return counts.reduce((sum, count) => sum + count, 0);
}
