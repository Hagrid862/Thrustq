// The queue shared between tabs (#580): two engines on one local database stand for two tabs, with no server.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { applyPullChanges, openLocalDatabase } from '../local-db';
import { ANA, id, pull, rows, upsert, useFreshIndexedDb, WEB, WORKSPACE } from '../local-db/testing';
import { Store } from '../store/store';
import { openWorkspaceSync, type StartOptions } from './start';

const ISSUE = id('d1');
const unreachable = async (): Promise<never> => {
  throw new Error('offline');
};
const options: StartOptions = { send: unreachable, sendPull: unreachable, pushDelay: null };

async function tab() {
  const store = new Store();
  const copy = await openWorkspaceSync({ userId: ANA, workspaceId: WORKSPACE }, store, options);
  return { ...copy, store, status: () => store.row('issue', ISSUE)?.status };
}

describe('a change queued in another tab', () => {
  beforeEach(async () => {
    useFreshIndexedDb();
    const { db } = await openLocalDatabase(ANA, WORKSPACE);
    await applyPullChanges(
      db,
      pull('1', [upsert('project', rows.project(WEB, 'WEB')), upsert('issue', rows.issue(ISSUE, WEB, 1))]),
      { resultMarkAtSend: 0 },
    );
    db.close();
  });

  it('shows without a server', async () => {
    const first = await tab();
    const second = await tab();
    await first.engine.mutate('issue.set_status', { issue_id: ISSUE, status: 'done' });
    await vi.waitFor(() => expect(second.status()).toBe('done'));
    // The count comes after the rows: the engine reads it from the queue once the store has them.
    await vi.waitFor(() => expect(second.engine.getStatus().pending).toBe(1));

    // And back: each tab hears the other.
    await second.engine.mutate('issue.set_status', { issue_id: ISSUE, status: 'canceled' });
    await vi.waitFor(() => expect(first.status()).toBe('canceled'));
    first.stop();
    second.stop();
  });

  it('brings along what a pull changed meanwhile, so nothing it covered flickers back', async () => {
    const first = await tab();
    const second = await tab();
    const { db } = await openLocalDatabase(ANA, WORKSPACE);
    await applyPullChanges(db, pull('2', [upsert('issue', { ...rows.issue(ISSUE, WEB, 1), title: 'Renamed' })]), {
      resultMarkAtSend: 0,
    });
    db.close();
    await first.engine.mutate('issue.set_status', { issue_id: ISSUE, status: 'done' });
    await vi.waitFor(() => expect(second.status()).toBe('done'));
    expect(second.store.row('issue', ISSUE)?.title).toBe('Renamed');
    first.stop();
    second.stop();
  });
});
