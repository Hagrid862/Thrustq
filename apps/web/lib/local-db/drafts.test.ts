import { beforeEach, describe, expect, it } from 'vitest';
import { applyPullChanges } from './confirmed-copy';
import { deleteDraft, pruneDrafts, putDraft, readDraft, readDrafts } from './drafts';
import { openLocalDatabase } from './open';
import type { DescriptionDraft } from './schema';
import { ANA, id, pull, rows, upsert, useFreshIndexedDb, WEB, WORKSPACE } from './testing';

const KEPT = id('d1');
const LOST = id('d2');

const draft = (issueId: string, text: string): DescriptionDraft => ({
  issue_id: issueId,
  text,
  base_version: 0,
  server_version: 1,
  source: 'rejected',
  updated_at: '2026-12-10T10:00:00.000Z',
});

describe('description drafts', () => {
  beforeEach(() => {
    useFreshIndexedDb();
  });

  it('stores one draft per issue, replaces it and deletes it', async () => {
    const { db } = await openLocalDatabase(ANA, WORKSPACE);
    await putDraft(db, draft(KEPT, 'first'));
    await putDraft(db, draft(KEPT, 'second'));
    await putDraft(db, draft(LOST, 'other'));
    expect((await readDraft(db, KEPT))?.text).toBe('second');
    expect(await readDrafts(db)).toHaveLength(2);
    await deleteDraft(db, KEPT);
    await deleteDraft(db, KEPT);
    expect(await readDraft(db, KEPT)).toBeUndefined();
  });

  it('prunes the drafts of issues the copy no longer holds', async () => {
    const { db } = await openLocalDatabase(ANA, WORKSPACE);
    await applyPullChanges(
      db,
      pull('1', [upsert('project', rows.project(WEB, 'WEB')), upsert('issue', rows.issue(KEPT, WEB, 1))]),
      { resultMarkAtSend: 0 },
    );
    await putDraft(db, draft(KEPT, 'kept'));
    await putDraft(db, draft(LOST, 'lost'));
    expect(await pruneDrafts(db)).toEqual([LOST]);
    expect((await readDrafts(db)).map((row) => row.issue_id)).toEqual([KEPT]);
    expect(await pruneDrafts(db)).toEqual([]);
  });
});
