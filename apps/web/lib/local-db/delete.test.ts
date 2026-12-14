import { Dexie } from 'dexie';
import { beforeEach, describe, expect, it } from 'vitest';
import { applyPullChanges } from './confirmed-copy';
import { deleteAllLocalDatabases, deleteLocalDatabase, listLocalDatabases } from './delete';
import { openLocalDatabase } from './open';
import { enqueueMutation } from './queue';
import { ANA, BEN, id, pull, rows, upsert, useFreshIndexedDb, WEB, WORKSPACE } from './testing';
import { uuid7 } from './uuid7';

const OTHER_WORKSPACE = id('2');

/** Every database name on the origin, straight from IndexedDB. */
async function databaseNames(): Promise<string[]> {
  return (await indexedDB.databases()).flatMap((database) => (database.name ? [database.name] : [])).sort();
}

async function filledDatabase(userId: string, workspaceId: string) {
  const { db } = await openLocalDatabase(userId, workspaceId);
  await applyPullChanges(db, pull('1', [upsert('project', rows.project(WEB, 'WEB'))]), { resultMarkAtSend: 0 });
  await enqueueMutation(db, { mutation_id: uuid7(), name: 'issue.set_title', args: {} });
  return db;
}

describe('deleting local databases', () => {
  beforeEach(() => {
    useFreshIndexedDb();
  });

  it('lists the databases by person and workspace', async () => {
    await filledDatabase(ANA, WORKSPACE);
    await filledDatabase(BEN, OTHER_WORKSPACE);
    expect(await listLocalDatabases()).toEqual(
      expect.arrayContaining([
        { name: `thrustq:${ANA}:${WORKSPACE}`, userId: ANA, workspaceId: WORKSPACE },
        { name: `thrustq:${BEN}:${OTHER_WORKSPACE}`, userId: BEN, workspaceId: OTHER_WORKSPACE },
      ]),
    );
  });

  it('leaves no Thrustq database or object store after a full delete, even with connections open', async () => {
    const open = await filledDatabase(ANA, WORKSPACE);
    await filledDatabase(ANA, OTHER_WORKSPACE);
    await filledDatabase(BEN, WORKSPACE);
    const stray = new Dexie('thrustq:left-by-an-older-version');
    stray.version(1).stores({ things: 'id' });
    await stray.open();
    stray.close();
    const unrelated = new Dexie('someone-else');
    unrelated.version(1).stores({ things: 'id' });
    await unrelated.open();
    unrelated.close();

    await deleteAllLocalDatabases();

    expect(await databaseNames()).toEqual(['someone-else']);
    expect(open.isOpen()).toBe(false);
    // Opening again starts from nothing: no rows, no queue, a new client_id.
    const { db, status } = await openLocalDatabase(ANA, WORKSPACE);
    expect(status).toBe('created');
    expect(await db.project.count()).toBe(0);
    expect(await db.queue.count()).toBe(0);
  });

  it('keeps the databases the filter keeps: the person signing in again', async () => {
    await filledDatabase(ANA, WORKSPACE);
    await filledDatabase(ANA, OTHER_WORKSPACE);
    await filledDatabase(BEN, WORKSPACE);
    await deleteAllLocalDatabases((database) => database.userId === BEN);
    expect(await databaseNames()).toEqual([`thrustq:${BEN}:${WORKSPACE}`]);
  });

  it('deletes one workspace of one person, queue included', async () => {
    await filledDatabase(ANA, WORKSPACE);
    await filledDatabase(ANA, OTHER_WORKSPACE);
    await deleteLocalDatabase(ANA, WORKSPACE);
    expect(await databaseNames()).toEqual([`thrustq:${ANA}:${OTHER_WORKSPACE}`]);
  });
});
