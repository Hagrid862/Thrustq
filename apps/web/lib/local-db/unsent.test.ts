import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { putDraft } from './drafts';
import { journalMutation } from './journal';
import { openLocalDatabase } from './open';
import { enqueueMutation, markMutationApplied } from './queue';
import { ANA, BEN, id, memoryStorage, useFreshIndexedDb, WORKSPACE } from './testing';
import { countUnsentChanges, countUnsentDrafts } from './unsent';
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
    vi.stubGlobal('localStorage', memoryStorage());
    useFreshIndexedDb();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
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

  it('counts a change a closed page left outside the queue, once', async () => {
    await queue(ANA, WORKSPACE, 1);
    const { db } = await openLocalDatabase(ANA, WORKSPACE);
    const [queued] = await db.queue.toArray();
    journalMutation(db.name, { mutation_id: queued?.mutation_id as string, name: 'issue.set_title', args: {} });
    journalMutation(db.name, { mutation_id: uuid7(), name: 'comment.create', args: {} });
    db.close();
    expect(await countUnsentChanges()).toBe(2);
  });

  it('counts a description draft: the text is only on this device (#579)', async () => {
    const { db } = await openLocalDatabase(ANA, WORKSPACE);
    await putDraft(db, {
      issue_id: id('42'),
      text: 'Kept after a conflict',
      base_version: 1,
      server_version: 2,
      source: 'rejected',
      updated_at: new Date().toISOString(),
    });
    db.close();
    expect(await countUnsentChanges()).toBe(1);
    expect(await countUnsentDrafts()).toBe(1);
  });

  it('counts no draft among queued changes', async () => {
    await queue(ANA, WORKSPACE, 2);
    expect(await countUnsentDrafts()).toBe(0);
  });

  it('leaves the databases as they were', async () => {
    await queue(ANA, WORKSPACE, 2);
    await countUnsentChanges();
    const { db } = await openLocalDatabase(ANA, WORKSPACE);
    expect(await db.queue.count()).toBe(2);
    db.close();
  });
});
