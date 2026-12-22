/**
 * Deleting local databases (ADR 0002, Access loss, point 3): sign-out, removal from a workspace (`404`), a `409`, and
 * someone else signing in after a `401`. Sending the queue first, when online, is the caller's business.
 */
import { Dexie } from 'dexie';
import { clearJournals } from './journal';
import { isLocalDatabaseName, localDatabaseName, parseLocalDatabaseName } from './schema';

export type LocalDatabaseRef = { name: string; userId: string; workspaceId: string };

/** The Thrustq databases on this origin whose names `localDatabaseName` made. */
export async function listLocalDatabases(): Promise<LocalDatabaseRef[]> {
  const names = await Dexie.getDatabaseNames();
  return names.flatMap((name) => {
    const parsed = parseLocalDatabaseName(name);
    return parsed ? [{ name, ...parsed }] : [];
  });
}

/**
 * Deletes one person's database of one workspace, queue included (removal from the workspace, a `409`). Open
 * connections to it close: Dexie closes on another connection's delete.
 */
export async function deleteLocalDatabase(userId: string, workspaceId: string): Promise<void> {
  const name = localDatabaseName(userId, workspaceId);
  const clear = () => clearJournals((database) => database !== name);
  // Before: a delete that fails, or a page that closes during it, must not leave the person's text behind. After: what
  // another tab wrote while its connection was still open.
  clear();
  await Dexie.delete(name);
  clear();
}

/**
 * Deletes every Thrustq database on this origin, also ones with names this version doesn't make (sign-out). With
 * `keep`, the databases it returns `true` for stay: someone signing in after a `401` keeps their own and deletes
 * everyone else's.
 */
export async function deleteAllLocalDatabases(keep?: (database: LocalDatabaseRef) => boolean): Promise<void> {
  const kept = (name: string) => {
    const parsed = parseLocalDatabaseName(name);
    return Boolean(keep && parsed && keep({ name, ...parsed }));
  };
  // Before and after, as in `deleteLocalDatabase`.
  clearJournals(kept);
  const names = (await Dexie.getDatabaseNames()).filter(isLocalDatabaseName);
  await Promise.all(names.filter((name) => !kept(name)).map((name) => Dexie.delete(name)));
  // By the copies' own names: also those of a database the browser no longer has.
  clearJournals(kept);
}
