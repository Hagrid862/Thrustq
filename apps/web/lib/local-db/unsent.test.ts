import { beforeEach, describe, expect, it } from 'vitest';
import { openLocalDatabase } from './open';
import { enqueueMutation, markMutationApplied } from './queue';
import { ANA, BEN, id, useFreshIndexedDb, WORKSPACE } from './testing';
import { countUnsentChanges } from './unsent';
import { uuid7 } from './uuid7';

const OTHER_WORKSPACE = id('2');

async function queue(userId: string, workspaceId: string, pending: number, applied = 0) {
  const { db } = await openLocalDatabase(userId, workspaceId);
  for (let i = 0; i < pending + applied; i++) {
    const mutationId = uuid7();
    await enqueueMutation(db, { mutation_id: mutationId, name: 'issue.set_title', args: {} });
    if (i >= pending) await markMutationApplied(db, mutationId, {});
  }
  db.close();
}

describe('countUnsentChanges', () => {
  beforeEach(() => {
    useFreshIndexedDb();
  });

  it('counts nothing when there is no local database', async () => {
    expect(await countUnsentChanges()).toBe(0);
  });

  it('counts the pending entries of every local database and leaves out the ones the server has', async () => {
    await queue(ANA, WORKSPACE, 2, 3);
    await queue(ANA, OTHER_WORKSPACE, 1);
    await queue(BEN, WORKSPACE, 0, 4);
    expect(await countUnsentChanges()).toBe(3);
  });

  it('leaves the databases as they were', async () => {
    await queue(ANA, WORKSPACE, 2);
    await countUnsentChanges();
    const { db } = await openLocalDatabase(ANA, WORKSPACE);
    expect(await db.queue.count()).toBe(2);
    db.close();
  });
});
