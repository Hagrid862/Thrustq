import { Dexie } from 'dexie';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyPullChanges } from './confirmed-copy';
import { deleteAllLocalDatabases, deleteLocalDatabase, listLocalDatabases } from './delete';
import { journaledMutationIds, journalMutation } from './journal';
import { openLocalDatabase } from './open';
import { enqueueMutation } from './queue';
import { ANA, BEN, id, memoryStorage, pull, rows, upsert, useFreshIndexedDb, WEB, WORKSPACE } from './testing';
import { uuid7 } from './uuid7';

const OTHER_WORKSPACE = id('2');

const databaseOf = (userId: string, workspaceId: string) => `thrustq:${userId}:${workspaceId}`;

/** Something a closed page left in `localStorage` for a database (`journal.ts`). */
function leftBehind(userId: string, workspaceId: string) {
  journalMutation(databaseOf(userId, workspaceId), { mutation_id: uuid7(), name: 'comment.create', args: {} });
}

const hasLeftBehind = (userId: string, workspaceId: string) =>
  journaledMutationIds(databaseOf(userId, workspaceId)).length > 0;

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
    vi.stubGlobal('localStorage', memoryStorage());
    useFreshIndexedDb();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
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

  it('deletes what a closed page left in localStorage with the database it belongs to', async () => {
    await filledDatabase(ANA, WORKSPACE);
    await filledDatabase(ANA, OTHER_WORKSPACE);
    leftBehind(ANA, WORKSPACE);
    leftBehind(ANA, OTHER_WORKSPACE);
    // Also of a database the browser no longer has.
    leftBehind(BEN, WORKSPACE);

    await deleteLocalDatabase(ANA, WORKSPACE);
    expect(hasLeftBehind(ANA, WORKSPACE)).toBe(false);
    expect(hasLeftBehind(ANA, OTHER_WORKSPACE)).toBe(true);

    await deleteAllLocalDatabases((database) => database.userId === ANA);
    expect(hasLeftBehind(ANA, OTHER_WORKSPACE)).toBe(true);
    expect(hasLeftBehind(BEN, WORKSPACE)).toBe(false);

    await deleteAllLocalDatabases();
    expect(localStorage.length).toBe(0);
  });

  it.each([
    ['fails', () => Promise.reject(new Error('The delete was blocked'))],
    ['never ends, the page closing first', () => new Promise<never>(() => {})],
  ])('leaves nothing of the person in localStorage when the delete %s', async (_case, outcome) => {
    await filledDatabase(ANA, WORKSPACE);
    leftBehind(ANA, WORKSPACE);
    vi.spyOn(Dexie, 'delete').mockImplementation(outcome as never);

    for (const remove of [() => deleteAllLocalDatabases(), () => deleteLocalDatabase(ANA, WORKSPACE)]) {
      leftBehind(ANA, WORKSPACE);
      void remove().catch(() => {});
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(hasLeftBehind(ANA, WORKSPACE)).toBe(false);
    }
  });

  it('deletes one workspace of one person, queue included', async () => {
    await filledDatabase(ANA, WORKSPACE);
    await filledDatabase(ANA, OTHER_WORKSPACE);
    await deleteLocalDatabase(ANA, WORKSPACE);
    expect(await databaseNames()).toEqual([`thrustq:${ANA}:${OTHER_WORKSPACE}`]);
  });
});
