import { Dexie } from 'dexie';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { openLocalDatabase } from './open';
import { LOCAL_SCHEMA_VERSION, localDatabaseName, storeDefinitions } from './schema';
import { ANA, useFreshIndexedDb, WORKSPACE } from './testing';
import { watchLocalDatabase } from './watch';

const NAME = localDatabaseName(ANA, WORKSPACE);

async function watched() {
  const { db } = await openLocalDatabase(ANA, WORKSPACE);
  const onLost = vi.fn();
  watchLocalDatabase(db, onLost);
  return { db, onLost };
}

/** A newer build in another tab: the same tables, the next schema version. */
async function upgrade() {
  const newer = new Dexie(NAME);
  newer.version(LOCAL_SCHEMA_VERSION + 1).stores({ ...storeDefinitions(), newer: 'id' });
  await newer.open();
  return newer;
}

const databases = async () => Dexie.getDatabaseNames();

describe('watchLocalDatabase', () => {
  beforeEach(() => {
    useFreshIndexedDb();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  it('closes for good when a newer build upgrades the database', async () => {
    const { db, onLost } = await watched();
    const newer = await upgrade();
    expect(onLost).toHaveBeenCalledExactlyOnceWith('upgraded');
    await expect(db.queue.toArray()).rejects.toThrow();
    expect(db.isOpen()).toBe(false);
    newer.close();
  });

  it('closes for good when another tab deletes it, and nothing creates it anew', async () => {
    const { db, onLost } = await watched();
    await Dexie.delete(NAME);
    expect(onLost).toHaveBeenCalledExactlyOnceWith('deleted');
    await expect(db.queue.add({ seq: 1 } as never)).rejects.toThrow();
    expect(await databases()).toEqual([]);
  });

  // The browser closes a connection on its own (the back/forward cache, a lost backend): Dexie reopens it on the next
  // use, and no `versionchange` reaches a closed connection.
  it('does not create a database deleted while the connection was closed', async () => {
    const { db, onLost } = await watched();
    db.close({ disableAutoOpen: false });
    await Dexie.delete(NAME);
    await expect(db.queue.toArray()).rejects.toThrow();
    expect(onLost).toHaveBeenCalledExactlyOnceWith('deleted');
    await expect(db.queue.toArray()).rejects.toThrow();
    expect(await databases()).toEqual([]);
  });

  it('does not use a database upgraded while the connection was closed', async () => {
    const { db, onLost } = await watched();
    db.close({ disableAutoOpen: false });
    (await upgrade()).close();
    await expect(db.queue.toArray()).rejects.toThrow();
    expect(onLost).toHaveBeenCalledExactlyOnceWith('upgraded');
  });

  // A rollback: the database stays at the newer build's version, and the older code has to work with it.
  it('keeps a database that was already newer than this code when it was opened', async () => {
    (await upgrade()).close();
    const { db, onLost } = await watched();
    expect(await db.queue.toArray()).toEqual([]);
    db.close({ disableAutoOpen: false });
    expect(await db.queue.toArray()).toEqual([]);
    expect(onLost).not.toHaveBeenCalled();
    db.close();
  });

  it('reopens the same database after such a close', async () => {
    const { db, onLost } = await watched();
    db.close({ disableAutoOpen: false });
    expect(await db.queue.toArray()).toEqual([]);
    expect(onLost).not.toHaveBeenCalled();
    db.close();
  });
});
