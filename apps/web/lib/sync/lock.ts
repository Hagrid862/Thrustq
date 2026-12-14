/**
 * The sync lock: one sync loop per local database (sync-protocol.md, The local database). Every tab of a person's
 * workspace shares one IndexedDB database, so a push (and the pulls of #167) runs only while holding an exclusive lock
 * named after it. A tab that waits for the lock reads the queue after it gets it, so it never sends what another tab
 * just pushed, and pushes from two tabs never interleave out of order.
 */

/** Runs `run` while holding the exclusive lock `name`; waits while someone else holds it. */
export type SyncLock = <T>(name: string, run: () => Promise<T>) => Promise<T>;

const held = new Map<string, Promise<unknown>>();

/**
 * A lock within this JavaScript realm only: for browsers without the Web Locks API, and for tests, where two engines
 * on one database stand for two tabs. Without Web Locks two real tabs may push the same mutations; the server answers
 * the second from its stored results, so the local copy stays correct, only the request is wasted.
 */
export const processLock: SyncLock = (name, run) => {
  const previous = held.get(name) ?? Promise.resolve();
  const result = previous.then(run, run);
  const tail = result.then(
    () => undefined,
    () => undefined,
  );
  held.set(name, tail);
  void tail.then(() => {
    if (held.get(name) === tail) held.delete(name);
  });
  return result;
};

/** The Web Locks API across tabs of this origin when the browser has it, else `processLock`. */
export const browserLock: SyncLock = (name, run) => {
  const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
  if (!locks) return processLock(name, run);
  return locks.request(name, { mode: 'exclusive' }, () => run());
};

/** The lock name of a local database. */
export function syncLockName(databaseName: string): string {
  return `${databaseName}:sync`;
}
