/**
 * Deleting local databases (ADR 0002, Access loss, point 3): sign-out, removal from a workspace (`404`), a `409`, and
 * someone else signing in after a `401`. Sending the queue first, when online, is the caller's business.
 */
import { Dexie } from 'dexie';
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
  await Dexie.delete(localDatabaseName(userId, workspaceId));
}

/**
 * Deletes every Thrustq database on this origin, also ones with names this version doesn't make (sign-out). With
 * `keep`, the databases it returns `true` for stay: someone signing in after a `401` keeps their own and deletes
 * everyone else's.
 */
export async function deleteAllLocalDatabases(keep?: (database: LocalDatabaseRef) => boolean): Promise<void> {
  const names = (await Dexie.getDatabaseNames()).filter(isLocalDatabaseName);
  await Promise.all(
    names
      .filter((name) => {
        const parsed = parseLocalDatabaseName(name);
        return !(keep && parsed && keep({ name, ...parsed }));
      })
      .map((name) => Dexie.delete(name)),
  );
}
