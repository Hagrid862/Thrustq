// What a pull shows and when (#610): a first download before it is stored, and a pull of another tab without a second
// read of the copy. Two engines on one local database stand for two tabs.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type LocalDatabase, openLocalDatabase } from '../local-db';
import { ANA, id, pull, remove, rows, TEAM, upsert, useFreshIndexedDb, WEB, WORKSPACE } from '../local-db/testing';
import { Store } from '../store/store';
import { SyncEngine } from './engine';
import { manualEnvironment } from './environment';
import { processLock } from './lock';
import { MAX_SHARED_CHANGES, type PullShare, sharePulls } from './pull-channel';
import { type FakePulls, fakePulls, fakeServer } from './testing';

const ISSUE = id('d1');
const OTHER = id('d2');

const issue = (issueId: string, number: number, title?: string) =>
  upsert('issue', { ...rows.issue(issueId, WEB, number), ...(title && { title }) });

const firstSync = pull(
  '1',
  [
    upsert('workspace', rows.workspace()),
    upsert('team', rows.team()),
    upsert('project', rows.project(WEB, 'WEB')),
    issue(ISSUE, 1),
    issue(OTHER, 2),
    upsert('comment', rows.comment(id('e1'), OTHER)),
  ],
  { bootstrap: { workspace: true, teams: [TEAM], projects: [WEB] } },
);

type Tab = { db: LocalDatabase; store: Store; engine: SyncEngine; share: PullShare };
let tabs: Tab[] = [];
let pulls: FakePulls;

async function openTab({ sharing = true } = {}): Promise<Tab> {
  const { db } = await openLocalDatabase(ANA, WORKSPACE);
  const store = new Store();
  const share = sharePulls(db);
  const engine = new SyncEngine({
    db,
    store,
    userId: ANA,
    workspaceId: WORKSPACE,
    send: (request, signal) => fakeServer().send(request, signal),
    sendPull: (request, signal) => pulls.send(request, signal),
    ...(sharing && { pulls: share }),
    lock: processLock,
    pushDelay: null,
    environment: manualEnvironment(),
  });
  await engine.load();
  const tab = { db, store, engine, share };
  tabs.push(tab);
  return tab;
}

/** Two tabs that both show the first sync. */
async function twoTabs(options?: { firstShares: boolean }): Promise<[Tab, Tab]> {
  const first = await openTab({ sharing: options?.firstShares ?? true });
  pulls.answer(firstSync);
  await first.engine.pull();
  return [first, await openTab()];
}

/** A broadcast is delivered in a later task. */
const delivered = () => new Promise((resolve) => setTimeout(resolve, 20));

/** How often a tab reads the issues of the copy from here on. */
const copyReads = (tab: Tab) => vi.spyOn(tab.db.issue, 'toArray');

beforeEach(() => {
  useFreshIndexedDb();
  pulls = fakePulls();
});
afterEach(() => {
  for (const tab of tabs) {
    tab.engine.close();
    tab.share.close();
    tab.db.close();
  }
  tabs = [];
  vi.restoreAllMocks();
});

describe('a download of the whole copy', () => {
  it('is in the store before it is in the database', async () => {
    const tab = await openTab();
    const shownAtWrite: (string | undefined)[] = [];
    tab.db.issue.hook('creating', () => {
      shownAtWrite.push(tab.store.row('issue', ISSUE)?.title);
    });
    pulls.answer(firstSync);
    expect(await tab.engine.pull()).toMatchObject({ status: 'pulled', cursor: '1' });
    expect(shownAtWrite).toEqual(['Issue 1', 'Issue 1']);
    expect(await tab.db.issue.count()).toBe(2);
  });

  it('that could not be stored is replaced by what the database holds after the next pull', async () => {
    const tab = await openTab();
    vi.spyOn(tab.db.issue, 'bulkPut').mockRejectedValueOnce(new Error('the disk is full'));
    pulls.answer(firstSync, pull('2', [issue(ISSUE, 1)], { bootstrap: firstSync.bootstrap }));
    expect(await tab.engine.pull()).toMatchObject({ status: 'failed' });
    expect(tab.store.row('issue', OTHER)).toBeDefined();
    expect(await tab.db.issue.count()).toBe(0);

    // The second answer no longer has one of the issues: the store must not keep it.
    expect(await tab.engine.pull()).toMatchObject({ status: 'pulled', cursor: '2' });
    expect(pulls.requests[1]?.cursor).toBeNull();
    expect(tab.store.row('issue', ISSUE)).toBeDefined();
    expect(tab.store.row('issue', OTHER)).toBeUndefined();
  });

  // What came after the first download: without one of the issues and the comment on it.
  const later = pull('2', [issue(ISSUE, 1, 'Renamed')], { bootstrap: firstSync.bootstrap });
  const full = (tab: Tab) => vi.spyOn(tab.db.issue, 'bulkPut').mockRejectedValue(new Error('the disk is full'));

  it('that cannot be stored either replaces the one shown before it', async () => {
    const tab = await openTab();
    full(tab);
    pulls.answer(firstSync, later);
    expect(await tab.engine.pull()).toMatchObject({ status: 'failed' });
    expect(await tab.engine.pull()).toMatchObject({ status: 'failed' });

    expect(await tab.db.issue.count()).toBe(0);
    expect(tab.store.row('issue', ISSUE)?.title).toBe('Renamed');
    expect(tab.store.row('issue', OTHER)).toBeUndefined();
    expect(tab.store.row('comment', id('e1'))).toBeUndefined();
  });

  it('that cannot be stored replaces the rows of a copy another tab reset', async () => {
    const [a, b] = await twoTabs();
    // The other tab drops the copy and its next request fails.
    pulls.answer({ type: 'reset', reason: 'inconsistent' });
    await a.engine.pull();
    full(b);
    pulls.answer(later);
    expect(await b.engine.pull()).toMatchObject({ status: 'failed' });

    expect(b.store.row('issue', ISSUE)?.title).toBe('Renamed');
    expect(b.store.row('issue', OTHER)).toBeUndefined();
  });

  it('that could not be stored stays on screen when another tab queues a change', async () => {
    const tab = await openTab();
    full(tab);
    pulls.answer(firstSync);
    await tab.engine.pull();
    const other = await openTab();
    await other.engine.mutate('issue.set_status', { issue_id: ISSUE, status: 'done' });

    await tab.engine.refreshQueue();
    expect(tab.store.row('issue', ISSUE)?.status).toBe('done');
    expect(tab.store.row('issue', OTHER)).toBeDefined();

    // And the next one that cannot be stored still replaces it.
    pulls.answer(later);
    await tab.engine.pull();
    expect(tab.store.row('issue', ISSUE)).toMatchObject({ title: 'Renamed', status: 'done' });
    expect(tab.store.row('issue', OTHER)).toBeUndefined();
  });
});

describe('a pull of another tab', () => {
  it('is applied from what that tab hands over, without reading the copy', async () => {
    const [a, b] = await twoTabs();
    const reads = copyReads(b);
    const untouched = b.store.confirmed.issue.get(OTHER);
    pulls.answer(pull('2', [issue(ISSUE, 1, 'Renamed')]), pull('3', [remove('comment', id('e1'))]));
    await a.engine.pull();
    await a.engine.pull();
    await delivered();

    pulls.answer(pull('3', []));
    expect(await b.engine.pull()).toMatchObject({ status: 'pulled', cursor: '3' });
    expect(reads).not.toHaveBeenCalled();
    expect(b.store.row('issue', ISSUE)?.title).toBe('Renamed');
    expect(b.store.row('comment', id('e1'))).toBeUndefined();
    expect(b.store.confirmed.issue.get(OTHER)).toBe(untouched);
  });

  it('is applied the same way when that tab queued a change', async () => {
    const [a, b] = await twoTabs();
    const reads = copyReads(b);
    pulls.answer(pull('2', [issue(ISSUE, 1, 'Renamed')]));
    await a.engine.pull();
    await delivered();

    await b.engine.refreshQueue();
    expect(reads).not.toHaveBeenCalled();
    expect(b.store.row('issue', ISSUE)?.title).toBe('Renamed');
  });

  it('takes what was purged along', async () => {
    const [a, b] = await twoTabs();
    const reads = copyReads(b);
    pulls.answer(pull('2', [], { purge: { projects: [WEB] } }));
    await a.engine.pull();
    await delivered();

    pulls.answer(pull('2', []));
    await b.engine.pull();
    expect(reads).not.toHaveBeenCalled();
    expect(b.store.row('project', WEB)).toBeUndefined();
    expect(b.store.rows('issue')).toEqual([]);
    expect(b.store.rows('comment')).toEqual([]);
  });

  it('is read from the database when that tab hands nothing over, and keeps the rows that did not change', async () => {
    // A tab of a build from before.
    const [a, b] = await twoTabs({ firstShares: false });
    const reads = copyReads(b);
    const untouched = b.store.confirmed.issue.get(OTHER);
    pulls.answer(pull('2', [issue(ISSUE, 1, 'Renamed')]));
    await a.engine.pull();
    await delivered();

    pulls.answer(pull('2', []));
    await b.engine.pull();
    expect(reads).toHaveBeenCalled();
    expect(b.store.row('issue', ISSUE)?.title).toBe('Renamed');
    expect(b.store.confirmed.issue.get(OTHER)).toBe(untouched);
    expect(b.store.row('issue', OTHER)).toBe(untouched);
  });

  it('is read from the database after that tab reset the copy', async () => {
    const [a, b] = await twoTabs();
    pulls.answer(pull('2', [issue(ISSUE, 1, 'Renamed')]));
    await a.engine.pull();
    pulls.answer(
      { type: 'reset', reason: 'inconsistent' },
      pull('2', [issue(ISSUE, 1, 'Renamed')], { bootstrap: firstSync.bootstrap }),
    );
    await a.engine.pull();
    await delivered();

    const reads = copyReads(b);
    pulls.answer(pull('2', []));
    await b.engine.pull();
    expect(reads).toHaveBeenCalled();
    expect(b.store.row('issue', OTHER)).toBeUndefined();
  });
});

describe('the pulls kept for another tab', () => {
  const at = (from: string, to: string, changes = 1) => ({
    from,
    to,
    response: pull(
      to,
      Array.from({ length: changes }, () => issue(ISSUE, 1, to)),
    ),
  });
  const pair = async () => {
    const [{ db }, other] = [await openTab(), await openTab()];
    const sender = sharePulls(db);
    return { sender, receiver: other.share };
  };

  it('lead from any of their states to a later one, and only where they are linked', async () => {
    const { sender, receiver } = await pair();
    for (const step of [at('a', 'b'), at('b', 'c'), at('d', 'e')]) sender.announce(step);
    await delivered();
    expect(receiver.path('a', 'c')?.map((response) => response.cursor)).toEqual(['b', 'c']);
    expect(receiver.path('b', 'c')?.map((response) => response.cursor)).toEqual(['c']);
    expect(receiver.path('a', 'e')).toBeNull();
    expect(receiver.path('c', 'd')).toBeNull();
    sender.close();
  });

  it('leave out one too large to hand over, and drop the oldest past the limit', async () => {
    const { sender, receiver } = await pair();
    sender.announce(at('a', 'b', MAX_SHARED_CHANGES + 1));
    await delivered();
    expect(receiver.path('a', 'b')).toBeNull();
    sender.announce(at('b', 'c', MAX_SHARED_CHANGES));
    sender.announce(at('c', 'd'));
    await delivered();
    expect(receiver.path('b', 'd')).toBeNull();
    expect(receiver.path('c', 'd')).toHaveLength(1);
    sender.close();
  });
});
