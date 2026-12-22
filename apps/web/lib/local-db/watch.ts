/**
 * Watches an open local database for being taken from under its tab (#580): a newer build upgrades it, or another tab
 * deletes it (sign-out, removal, someone else signing in). The browser can also close the connection on its own (the
 * back/forward cache, storage cleared), and Dexie then reopens it later: what it finds may be newer, or nothing.
 *
 * In every case the connection closes for good. Dexie would otherwise reopen it, writing this build's rows into a
 * newer database, or creating the deleted one anew.
 *
 * One change IndexedDB never announces: a newer build taking over a database this one reset after a rollback. A pull
 * finds it (`CopyTakenError`) and reports it with the function `watchLocalDatabase` returns.
 */
import type { LocalDatabase } from './schema';

export type LocalDatabaseLoss = 'upgraded' | 'deleted';

/**
 * Calls `onLost` once, right before `db` closes. Call it with the database just opened. Returns a function that says
 * a newer build has taken the copy over, for what no event tells.
 */
export function watchLocalDatabase(db: LocalDatabase, onLost: (loss: LocalDatabaseLoss) => void): () => void {
  let lost = false;
  const lose = (loss: LocalDatabaseLoss) => {
    if (lost) return;
    lost = true;
    onLost(loss);
    // Also turns Dexie's auto-open off: nothing reopens or creates it.
    db.close();
  };
  db.on('versionchange', (event) => {
    lose(event.newVersion === null ? 'deleted' : 'upgraded');
    // Dexie's own handler would close with auto-open on.
    return false;
  });
  // The version on disk as the watch starts. It may be newer than this code's: after a rollback the older build opens
  // the newer database at that number and resets its copy (`open.ts`), and uses it.
  const opened = db.backendDB().version;
  // The next two answer a reopen. Only a reopen after a delete creates the database, and throwing here takes that back.
  db.on('populate', () => {
    lose('deleted');
    throw new Error(`The local database ${db.name} was deleted`);
  });
  db.on(
    'ready',
    () => {
      // Also runs at once, on the connection that is open now. The native number: `verno` stays at this code's.
      if (db.backendDB().version > opened) lose('upgraded');
    },
    true,
  );
  return () => lose('upgraded');
}
