/** Where this device still has a comment, whichever tab posted it (`held.ts`). */
import type { SyncRow } from '@thrustq/shared';
import { Dexie } from 'dexie';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { commentHold, watchComment } from './held';
import { forgetMutations, journalMutation } from './journal';
import { openLocalDatabase } from './open';
import { enqueueMutation, removeMutations } from './queue';
import { ANA, id, memoryStorage, useFreshIndexedDb, WORKSPACE } from './testing';
import { uuid7 } from './uuid7';

const COMMENT = id('c9');
const create = () => ({ mutation_id: uuid7(), name: 'comment.create', args: { id: COMMENT } });
const open = async () => (await openLocalDatabase(ANA, WORKSPACE)).db;

describe('commentHold', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', memoryStorage());
    useFreshIndexedDb();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('is gone when the comment is nowhere on this device', async () => {
    const db = await open();
    await enqueueMutation(db, { mutation_id: uuid7(), name: 'comment.create', args: { id: id('c8') } });
    expect(await commentHold(db, COMMENT)).toBe('gone');
    db.close();
  });

  it('is queued while only the journal has it, before the queue does', async () => {
    const db = await open();
    journalMutation(db.name, create());
    expect(await commentHold(db, COMMENT)).toBe('queued');
    db.close();
  });

  it('is queued while the queue has it', async () => {
    const db = await open();
    await enqueueMutation(db, create());
    expect(await commentHold(db, COMMENT)).toBe('queued');
    db.close();
  });

  it('is confirmed once the row is in the confirmed copy', async () => {
    const db = await open();
    // Only the ID is read.
    await db.comment.put({ id: COMMENT } as SyncRow<'comment'>);
    expect(await commentHold(db, COMMENT)).toBe('confirmed');
    db.close();
  });

  it('does not query a closed database, which would bring a deleted one back', async () => {
    const db = await open();
    // Sign-out in another tab: the connection closes, and a query would open it again.
    await Dexie.delete(db.name);
    const change = vi.fn();
    const stop = watchComment(db, COMMENT, change, vi.fn());
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(await Dexie.getDatabaseNames()).not.toContain(db.name);
    expect(change).not.toHaveBeenCalled();
    stop();
  });

  it('keeps watching after the journal has answered', async () => {
    const db = await open();
    const entry = create();
    journalMutation(db.name, entry);
    const change = vi.fn();
    const stop = watchComment(db, COMMENT, change, vi.fn());
    await vi.waitFor(() => expect(change).toHaveBeenLastCalledWith('queued'));
    // The queue gets it and the copy goes; then the server refuses it.
    await enqueueMutation(db, entry);
    forgetMutations(db.name, [entry.mutation_id]);
    await removeMutations(db, [entry.mutation_id]);
    await vi.waitFor(() => expect(change).toHaveBeenLastCalledWith('gone'));
    stop();
    db.close();
  });

  it('does not report the error of a database that closed under the query', async () => {
    const db = await open();
    const count = vi.spyOn(db.queue, 'count').mockImplementation(() => {
      db.close();
      return Dexie.Promise.reject(new Error('The database is closed'));
    });
    const failed = vi.fn();
    const stop = watchComment(db, COMMENT, vi.fn(), failed);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(count).toHaveBeenCalled();
    expect(failed).not.toHaveBeenCalled();
    stop();
  });

  it('reports each change to a watcher until it stops', async () => {
    const db = await open();
    const entry = create();
    await enqueueMutation(db, entry);
    const change = vi.fn();
    const stop = watchComment(db, COMMENT, change, vi.fn());
    await vi.waitFor(() => expect(change).toHaveBeenLastCalledWith('queued'));
    await removeMutations(db, [entry.mutation_id]);
    await vi.waitFor(() => expect(change).toHaveBeenLastCalledWith('gone'));
    stop();
    db.close();
  });
});
