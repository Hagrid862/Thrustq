import { uuid7Schema } from '@thrustq/shared';
import { Dexie } from 'dexie';
import { beforeEach, describe, expect, it } from 'vitest';
import { applyPullChanges } from './confirmed-copy';
import { putDraft, readDrafts } from './drafts';
import { openLocalDatabase } from './open';
import { enqueueMutation, markMutationApplied, readQueue } from './queue';
import { LOCAL_SCHEMA_VERSION, localDatabaseName } from './schema';
import { getSyncState } from './sync-state';
import { ANA, BEN, id, pull, rows, TEAM, upsert, useFreshIndexedDb, WEB, WORKSPACE } from './testing';
import { uuid7 } from './uuid7';

const ISSUE = id('d1');
const sync = pull('1042', [upsert('project', rows.project(WEB, 'WEB')), upsert('issue', rows.issue(ISSUE, WEB))], {
  bootstrap: { workspace: true, teams: [TEAM], projects: [WEB] },
});

/** A database as another version of the code left it: raw Dexie with its own schema and rows. */
async function writeOtherVersion(
  dexieVersion: number,
  stores: Record<string, string>,
  data: Record<string, unknown[]>,
): Promise<void> {
  const old = new Dexie(localDatabaseName(ANA, WORKSPACE));
  old.version(dexieVersion).stores(stores);
  await old.open();
  for (const [table, values] of Object.entries(data)) await old.table(table).bulkPut(values);
  old.close();
}

const oldQueueEntry = (mutationId: string, seq: number) => ({
  seq,
  mutation_id: mutationId,
  name: 'issue.set_status',
  args: { issue_id: ISSUE, status: 'done' },
  state: 'pending',
  error_count: 2,
});

const oldMeta = (schemaVersion: number) => ({
  key: 'sync',
  user_id: ANA,
  workspace_id: WORKSPACE,
  client_id: '01939000-0000-7000-8000-00000000c1a1',
  cursor: '1042',
  held_teams: [TEAM],
  held_projects: [WEB],
  schema_version: schemaVersion,
  protocol_version: 1,
  result_mark: 4,
});

describe('openLocalDatabase', () => {
  beforeEach(() => {
    useFreshIndexedDb();
  });

  it('creates a database with a new client_id and asks for a full download', async () => {
    const { db, status, fullDownloadNeeded } = await openLocalDatabase(ANA, WORKSPACE);
    expect(db.name).toBe(`thrustq:${ANA}:${WORKSPACE}`);
    expect(status).toBe('created');
    expect(fullDownloadNeeded).toBe(true);
    const state = await getSyncState(db);
    expect(uuid7Schema.safeParse(state.clientId).success).toBe(true);
    expect(state).toMatchObject({ cursor: null, held: { teams: [], projects: [] } });
  });

  it('keeps the confirmed copy, the queue, the cursor and the client_id across a reload', async () => {
    const first = await openLocalDatabase(ANA, WORKSPACE);
    await applyPullChanges(first.db, sync, { resultMarkAtSend: 0 });
    const [pending, applied] = [uuid7(), uuid7()];
    await enqueueMutation(first.db, { mutation_id: applied, name: 'issue.set_title', args: { title: 'A' } });
    await enqueueMutation(first.db, { mutation_id: pending, name: 'issue.set_title', args: { title: 'B' } });
    await markMutationApplied(first.db, applied, {});
    const before = await getSyncState(first.db);
    first.db.close();

    const reloaded = await openLocalDatabase(ANA, WORKSPACE);
    expect(reloaded.status).toBe('ready');
    expect(reloaded.fullDownloadNeeded).toBe(false);
    expect(await getSyncState(reloaded.db)).toEqual(before);
    expect(await reloaded.db.issue.get(ISSUE)).toEqual(rows.issue(ISSUE, WEB));
    expect((await readQueue(reloaded.db)).map((entry) => [entry.mutation_id, entry.state])).toEqual([
      [applied, 'applied'],
      [pending, 'pending'],
    ]);
  });

  it('gives every person and workspace a database of its own', async () => {
    const ana = await openLocalDatabase(ANA, WORKSPACE);
    await applyPullChanges(ana.db, sync, { resultMarkAtSend: 0 });
    const ben = await openLocalDatabase(BEN, WORKSPACE);
    const otherWorkspace = await openLocalDatabase(ANA, id('2'));
    expect(ben.status).toBe('created');
    expect(await ben.db.issue.count()).toBe(0);
    expect(await otherWorkspace.db.issue.count()).toBe(0);
    expect((await getSyncState(ben.db)).clientId).not.toBe((await getSyncState(ana.db)).clientId);
  });

  describe('on a local schema or protocol version mismatch', () => {
    it('drops the confirmed copy and keeps the queue and the client_id (same tables)', async () => {
      const first = await openLocalDatabase(ANA, WORKSPACE);
      await applyPullChanges(first.db, sync, { resultMarkAtSend: 0 });
      const mutationId = uuid7();
      await enqueueMutation(first.db, { mutation_id: mutationId, name: 'issue.set_title', args: {} });
      const { clientId } = await getSyncState(first.db);
      const meta = await first.db.meta.get('sync');
      await first.db.meta.put({ ...(meta as NonNullable<typeof meta>), schema_version: LOCAL_SCHEMA_VERSION - 1 });
      first.db.close();

      const reopened = await openLocalDatabase(ANA, WORKSPACE);
      expect(reopened.status).toBe('schema_reset');
      expect(reopened.fullDownloadNeeded).toBe(true);
      expect(await reopened.db.issue.count()).toBe(0);
      expect(await reopened.db.project.count()).toBe(0);
      expect(await getSyncState(reopened.db)).toEqual({ clientId, cursor: null, held: { teams: [], projects: [] } });
      expect((await readQueue(reopened.db)).map((entry) => entry.mutation_id)).toEqual([mutationId]);
    });

    it('resets when the copy was downloaded by another protocol version', async () => {
      const first = await openLocalDatabase(ANA, WORKSPACE);
      await applyPullChanges(first.db, sync, { resultMarkAtSend: 0 });
      const meta = await first.db.meta.get('sync');
      await first.db.meta.put({ ...(meta as NonNullable<typeof meta>), protocol_version: 0 });
      first.db.close();

      const reopened = await openLocalDatabase(ANA, WORKSPACE);
      expect(reopened.status).toBe('schema_reset');
      expect(await reopened.db.issue.count()).toBe(0);
    });

    it('upgrades an older database in place and drops tables this version no longer has', async () => {
      const mutationId = uuid7();
      await writeOtherVersion(
        0.5,
        { queue: '++seq, &mutation_id', meta: 'key', issue: 'id', retired: 'id' },
        {
          queue: [oldQueueEntry(mutationId, 3)],
          meta: [oldMeta(0)],
          issue: [rows.issue(ISSUE, WEB)],
          retired: [{ id: 'x' }],
        },
      );

      const { db, status, fullDownloadNeeded } = await openLocalDatabase(ANA, WORKSPACE);
      expect([status, fullDownloadNeeded]).toEqual(['schema_reset', true]);
      expect(db.tables.map((table) => table.name)).not.toContain('retired');
      expect(await db.issue.count()).toBe(0);
      expect((await getSyncState(db)).clientId).toBe(oldMeta(0).client_id);
      expect(await readQueue(db)).toEqual([
        { ...oldQueueEntry(mutationId, 3), result: null, applied_mark: null, state: 'pending' },
      ]);
    });

    it('rescues the queue and the client_id from a newer database it cannot open', async () => {
      const [pending, applied] = [uuid7(), uuid7()];
      await writeOtherVersion(
        LOCAL_SCHEMA_VERSION + 1,
        { queue: '++seq, &mutation_id, state', meta: 'key', issue: 'id, project_id', newer: 'id' },
        {
          queue: [
            oldQueueEntry(pending, 1),
            { ...oldQueueEntry(applied, 2), state: 'applied', result: { number: 3 }, applied_mark: 9 },
            { seq: 3, junk: true },
          ],
          meta: [oldMeta(LOCAL_SCHEMA_VERSION + 1)],
          issue: [rows.issue(ISSUE, WEB)],
        },
      );

      const { db, status, fullDownloadNeeded } = await openLocalDatabase(ANA, WORKSPACE);
      expect([status, fullDownloadNeeded]).toEqual(['schema_reset', true]);
      expect(db.verno).toBe(LOCAL_SCHEMA_VERSION);
      expect(await db.issue.count()).toBe(0);
      expect(await getSyncState(db)).toEqual({
        clientId: oldMeta(0).client_id,
        cursor: null,
        held: { teams: [], projects: [] },
      });
      expect((await readQueue(db)).map((entry) => [entry.mutation_id, entry.state, entry.applied_mark])).toEqual([
        [pending, 'pending', null],
        [applied, 'applied', 0],
      ]);
    });

    it('keeps the description drafts when the confirmed copy is dropped', async () => {
      const first = await openLocalDatabase(ANA, WORKSPACE);
      await applyPullChanges(first.db, sync, { resultMarkAtSend: 0 });
      const draft = {
        issue_id: ISSUE,
        text: 'My text',
        base_version: 2,
        server_version: 3,
        source: 'edited' as const,
        updated_at: '2026-12-10T10:00:00.000Z',
      };
      await putDraft(first.db, draft);
      const meta = await first.db.meta.get('sync');
      await first.db.meta.put({ ...(meta as NonNullable<typeof meta>), schema_version: LOCAL_SCHEMA_VERSION - 1 });
      first.db.close();

      const reopened = await openLocalDatabase(ANA, WORKSPACE);
      expect(reopened.status).toBe('schema_reset');
      expect(await reopened.db.issue.count()).toBe(0);
      expect(await readDrafts(reopened.db)).toEqual([draft]);
    });

    it('keeps a draft of a document a document’s, so “Use mine” saves it as one (#710)', async () => {
      const first = await openLocalDatabase(ANA, WORKSPACE);
      const draft = {
        issue_id: ISSUE,
        kind: 'document' as const,
        text: 'My text',
        base_version: 2,
        server_version: 3,
        source: 'rejected' as const,
        updated_at: '2026-12-10T10:00:00.000Z',
      };
      await putDraft(first.db, draft);
      const meta = await first.db.meta.get('sync');
      await first.db.meta.put({ ...(meta as NonNullable<typeof meta>), schema_version: LOCAL_SCHEMA_VERSION - 1 });
      first.db.close();

      const reopened = await openLocalDatabase(ANA, WORKSPACE);
      expect(reopened.status).toBe('schema_reset');
      expect(await readDrafts(reopened.db)).toEqual([draft]);
    });

    it('rescues the description drafts from a newer database it cannot open, and from an older one without the table', async () => {
      const draft = { issue_id: ISSUE, text: 'My text', base_version: 0, server_version: 1, source: 'rejected' };
      await writeOtherVersion(
        LOCAL_SCHEMA_VERSION + 1,
        { queue: '++seq, &mutation_id', meta: 'key', drafts: 'issue_id', newer: 'id' },
        { meta: [oldMeta(LOCAL_SCHEMA_VERSION + 1)], drafts: [draft, { issue_id: 'junk' }] },
      );
      const rescued = await openLocalDatabase(ANA, WORKSPACE);
      expect(await readDrafts(rescued.db)).toEqual([{ ...draft, updated_at: new Date(0).toISOString() }]);
      rescued.db.close();
      await Dexie.delete(localDatabaseName(ANA, WORKSPACE));

      // Version 1 had no drafts table: the upgrade adds it, empty.
      await writeOtherVersion(0.5, { queue: '++seq, &mutation_id', meta: 'key' }, { meta: [oldMeta(1)] });
      const upgraded = await openLocalDatabase(ANA, WORKSPACE);
      expect(await readDrafts(upgraded.db)).toEqual([]);
    });

    it('keeps the retry time, updated in place or rescued', async () => {
      const push_hold = { at: 1, until: 3, failures: 2, firm_until: 3 };
      for (const version of [0.5, LOCAL_SCHEMA_VERSION + 1]) {
        await writeOtherVersion(
          version,
          { queue: '++seq, &mutation_id', meta: 'key' },
          { meta: [{ ...oldMeta(0), push_hold }] },
        );
        const { db } = await openLocalDatabase(ANA, WORKSPACE);
        expect((await db.meta.get('sync'))?.push_hold).toEqual(push_hold);
        db.close();
        await Dexie.delete(localDatabaseName(ANA, WORKSPACE));
      }
    });

    it('keeps what tells two tabs’ description texts apart: the parts of a draft and what a save was typed on', async () => {
      const draft = {
        issue_id: ISSUE,
        text: 'Mine\n\nOther',
        parts: ['Mine', 'Other'],
        base_version: 0,
        server_version: 1,
        source: 'rejected',
        updated_at: '2026-12-10T10:00:00.000Z',
      };
      const typed = { ...oldQueueEntry(uuid7(), 1), over: 'Mine' };
      const useMine = { ...oldQueueEntry(uuid7(), 2), over: null };
      await writeOtherVersion(
        LOCAL_SCHEMA_VERSION + 1,
        { queue: '++seq, &mutation_id', meta: 'key', drafts: 'issue_id' },
        { queue: [typed, useMine], meta: [oldMeta(LOCAL_SCHEMA_VERSION + 1)], drafts: [draft] },
      );
      const { db } = await openLocalDatabase(ANA, WORKSPACE);
      expect(await readDrafts(db)).toEqual([draft]);
      expect((await readQueue(db)).map((entry) => entry.over)).toEqual(['Mine', null]);
    });

    it('rescues the queue when a table changed its primary key', async () => {
      const mutationId = uuid7();
      await writeOtherVersion(
        0.5,
        { queue: '++seq, &mutation_id', meta: 'key', issue: '++local_id' },
        { queue: [oldQueueEntry(mutationId, 1)], meta: [oldMeta(0)], issue: [{ id: ISSUE }] },
      );
      const { db, status } = await openLocalDatabase(ANA, WORKSPACE);
      expect(status).toBe('schema_reset');
      expect(await db.issue.count()).toBe(0);
      expect((await readQueue(db)).map((entry) => entry.mutation_id)).toEqual([mutationId]);
    });
  });
});
