/**
 * Watches an open local database for being taken from under its tab (#580): a newer build upgrades it, or another tab
 * deletes it (sign-out, removal, someone else signing in). The browser can also close the connection on its own (the
 * back/forward cache, storage cleared), and Dexie then reopens it later: what it finds may be newer, or nothing.
 *
 * In every case the connection closes for good. Dexie would otherwise reopen it, writing this build's rows into a
 * newer database, or creating the deleted one anew.
 */
import { LOCAL_SCHEMA_VERSION, type LocalDatabase } from './schema';

export type LocalDatabaseLoss = 'upgraded' | 'deleted';

/** Calls `onLost` once, right before `db` closes. Call it with the database just opened. */
export function watchLocalDatabase(db: LocalDatabase, onLost: (loss: LocalDatabaseLoss) => void): void {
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
  // The next two run on a reopen: the first open is behind us. Only a reopen after a delete creates the database, and
  // throwing here takes that back.
  db.on('populate', () => {
    lose('deleted');
    throw new Error(`The local database ${db.name} was deleted`);
  });
  db.on(
    'ready',
    () => {
      // The native number: `verno` stays at this code's after a reopen. Dexie stores its versions times ten.
      if (db.backendDB().version > LOCAL_SCHEMA_VERSION * 10) lose('upgraded');
    },
    true,
  );
}
