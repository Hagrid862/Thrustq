import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyPullChanges, type LocalDatabase, openLocalDatabase, readQueue, uuid7 } from '../local-db';
import { ANA, id, pull, rows, upsert, useFreshIndexedDb, WEB, WORKSPACE } from '../local-db/testing';
import { Store } from '../store/store';
import { SyncEngine, type SyncEngineOptions } from './engine';
import { manualEnvironment } from './environment';
import { processLock } from './lock';
import { type Rollback, showRollbackNotices } from './rollbacks';
import { type FakePulls, type FakeServer, fakePulls, fakeServer } from './testing';

const ISSUE = id('d1');
const OTHER = id('d2');

type Tab = { db: LocalDatabase; store: Store; engine: SyncEngine; rollbacks: Rollback[][]; toasts: string[] };
let tabs: Tab[] = [];

async function openTab(server: FakeServer, pulls: FakePulls, options: Partial<SyncEngineOptions> = {}): Promise<Tab> {
  const { db } = await openLocalDatabase(ANA, WORKSPACE);
  const store = new Store();
  const rollbacks: Rollback[][] = [];
  const toasts: string[] = [];
  const engine = new SyncEngine({
    db,
    store,
    userId: ANA,
    workspaceId: WORKSPACE,
    send: (request, signal) => server.send(request, signal),
    sendPull: (request, signal) => pulls.send(request, signal),
    lock: processLock,
    pushDelay: null,
    environment: manualEnvironment(),
    onRollback: (batch) => {
      rollbacks.push(batch);
      showRollbackNotices(batch, (text) => {
        toasts.push(text);
        return text;
      });
    },
    ...options,
  });
  await engine.load();
  const tab = { db, store, engine, rollbacks, toasts };
  tabs.push(tab);
  return tab;
}

/** The confirmed copy: project WEB with WEB-1 and WEB-2, at cursor 1. */
async function seed(): Promise<void> {
  const { db } = await openLocalDatabase(ANA, WORKSPACE);
  await applyPullChanges(
    db,
    pull(
      '1',
      [
        upsert('project', rows.project(WEB, 'WEB')),
        upsert('issue', rows.issue(ISSUE, WEB, 1)),
        upsert('issue', rows.issue(OTHER, WEB, 2)),
      ],
      { bootstrap: { projects: [WEB] } },
    ),
    { resultMarkAtSend: 0 },
  );
  db.close();
}

/** Waits until `check` holds, polling with a bound. */
async function until(check: () => boolean, timeout = 2000): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeout) throw new Error('Timed out');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

const names = async (db: LocalDatabase) => (await readQueue(db)).map((entry) => entry.name);

describe('rejections and drops', () => {
  let server: FakeServer;
  let pulls: FakePulls;
  beforeEach(async () => {
    useFreshIndexedDb();
    server = fakeServer();
    pulls = fakePulls();
    await seed();
  });
  afterEach(() => {
    for (const tab of tabs) {
      tab.engine.close();
      tab.db.close();
    }
    tabs = [];
    vi.restoreAllMocks();
  });

  it('rolls a rejected mutation back and raises exactly one toast per issue', async () => {
    const { db, store, engine, rollbacks, toasts } = await openTab(server, pulls);
    const status = await engine.mutate('issue.set_status', { issue_id: ISSUE, status: 'done' });
    const priority = await engine.mutate('issue.set_priority', { issue_id: ISSUE, priority: 'high' });
    const other = await engine.mutate('issue.set_status', { issue_id: OTHER, status: 'canceled' });
    expect(store.row('issue', ISSUE)?.status).toBe('done');
    server.rejectWith.set(status.mutationId, 'archived');
    server.reject.add(priority.mutationId);
    server.reject.add(other.mutationId);

    const outcome = await engine.push();

    expect(outcome.status).toBe('pushed');
    // Rolled back: the rows show the confirmed values again, the queue is empty.
    expect(store.row('issue', ISSUE)).toMatchObject({ status: 'todo', priority: 'none' });
    expect(store.row('issue', OTHER)?.status).toBe('todo');
    expect(await names(db)).toEqual([]);
    expect(await status.settled).toMatchObject({ status: 'rejected', code: 'archived' });
    // One batch, three rollbacks, two issues: two toasts.
    expect(rollbacks).toHaveLength(1);
    expect(rollbacks[0]).toHaveLength(3);
    expect(toasts).toEqual([
      'Couldn’t save WEB-1: this project is archived.',
      'Couldn’t save WEB-2: you no longer have access.',
    ]);
  });

  it('drops the dependants of a rejected create with it, under the same toast', async () => {
    const { db, store, engine, toasts } = await openTab(server, pulls);
    const created = uuid7();
    const create = await engine.mutate('issue.create', { id: created, project_id: WEB, title: 'New' });
    const comment = await engine.mutate('comment.create', { id: uuid7(), issue_id: created, body: 'Hi' });
    const edit = await engine.mutate('issue.set_title', { issue_id: created, title: 'Renamed' });
    const unrelated = await engine.mutate('issue.set_title', { issue_id: OTHER, title: 'Kept' });
    server.reject.add(create.mutationId);
    // The server answers the dependants `not_found` too, but they never get there: the push stops being one
    // request per entry only in this fake. What matters is what stays in the queue.
    server.reject.add(comment.mutationId);
    server.reject.add(edit.mutationId);

    await engine.push();

    expect(store.row('issue', created)).toBeUndefined();
    expect(store.row('issue', OTHER)?.title).toBe('Kept');
    expect(await names(db)).toEqual(['issue.set_title']);
    expect((await readQueue(db))[0]?.mutation_id).toBe(unrelated.mutationId);
    expect(toasts).toEqual(['Couldn’t save WEB-?: you no longer have access.']);
  });

  it('runs the dangling rule after a rejection even for entries not yet sent', async () => {
    const { db, engine, rollbacks } = await openTab(server, pulls);
    const created = uuid7();
    const create = await engine.mutate('issue.create', { id: created, project_id: WEB, title: 'New' });
    server.reject.add(create.mutationId);
    // Sent alone: the comment is queued once the push is on the wire, after it read the queue.
    let open = () => {};
    server.gate = new Promise((resolve) => {
      open = resolve;
    });
    const pushing = engine.push();
    await until(() => server.requests.length === 1);
    const comment = await engine.mutate('comment.create', { id: uuid7(), issue_id: created, body: 'Hi' });
    open();
    await pushing;
    expect(server.requests).toEqual([[create.mutationId]]);

    expect(await names(db)).toEqual([]);
    expect(await comment.settled).toEqual({ status: 'dropped' });
    expect(rollbacks[0]?.map((rollback) => rollback.reason.kind)).toEqual(['rejected', 'dangling']);
  });

  it('purge removes the rows and the pending mutations for them, with one notice per issue', async () => {
    const { db, store, engine, toasts } = await openTab(server, pulls);
    const status = await engine.mutate('issue.set_status', { issue_id: ISSUE, status: 'done' });
    await engine.mutate('issue.set_title', { issue_id: ISSUE, title: 'Lost' });
    const created = uuid7();
    await engine.mutate('issue.create', { id: created, project_id: WEB, title: 'New' });
    await engine.mutate('comment.create', { id: uuid7(), issue_id: created, body: 'Hi' });
    pulls.answer(pull('2', [], { purge: { projects: [WEB] } }));

    const outcome = await engine.pull();

    expect(outcome.status).toBe('pulled');
    expect(await names(db)).toEqual([]);
    expect(await db.issue.count()).toBe(0);
    expect(store.row('issue', ISSUE)).toBeUndefined();
    expect(store.row('issue', created)).toBeUndefined();
    expect(await status.settled).toEqual({ status: 'dropped' });
    expect(toasts).toEqual([
      'Couldn’t save WEB-1: you no longer have access.',
      'Couldn’t save WEB-?: you no longer have access.',
    ]);
  });

  it('tells a purge once: the next pull, and a change that is not about an issue, say nothing more or one thing', async () => {
    const { db, engine, toasts } = await openTab(server, pulls);
    await engine.mutate('issue.set_status', { issue_id: ISSUE, status: 'done' });
    await engine.mutate('issue.set_title', { issue_id: ISSUE, title: 'Lost' });
    pulls.answer(pull('2', [], { purge: { projects: [WEB] } }), pull('3', []), pull('4', []));

    await engine.pull();
    expect(toasts).toEqual(['Couldn’t save WEB-1: you no longer have access.']);

    await engine.pull();
    await engine.pull();
    expect(await names(db)).toEqual([]);
    expect(toasts).toHaveLength(1);
  });

  it('names a purged project change that is not about an issue in one notice without an ID', async () => {
    const { db, engine, toasts } = await openTab(server, pulls);
    await engine.mutate('project.rename', { project_id: WEB, name: 'Renamed' });
    await engine.mutate('project.rename', { project_id: WEB, name: 'Renamed again' });
    pulls.answer(pull('2', [], { purge: { projects: [WEB] } }));

    await engine.pull();

    expect(await names(db)).toEqual([]);
    expect(toasts).toEqual(['Couldn’t save your change: you no longer have access.']);
  });

  it('keeps entries whose rows survive a pull, and an applied entry even when its row is gone', async () => {
    const { db, engine, toasts } = await openTab(server, pulls);
    const applied = await engine.mutate('issue.set_title', { issue_id: OTHER, title: 'Done before' });
    await engine.push();
    await expect(applied.settled).resolves.toMatchObject({ status: 'applied' });
    await engine.mutate('issue.set_status', { issue_id: ISSUE, status: 'done' });
    // WEB-2 was deleted elsewhere; the pull was sent before the applied result, so the entry stays.
    pulls.answer(() => pull('2', [{ entity: 'issue', id: OTHER, op: 'delete' }]));

    await engine.pull();

    expect(await names(db)).toEqual(['issue.set_status']);
    expect(toasts).toEqual([]);
  });

  it('settles a mutation another tab pushed when it leaves the queue', async () => {
    const first = await openTab(server, pulls);
    const second = await openTab(server, pulls);
    const handle = await first.engine.mutate('label.create', { id: uuid7(), name: 'Bug', color: 'red' });

    await second.engine.push();
    pulls.answer(pull('2', []));
    await first.engine.pull();

    await expect(handle.settled).resolves.toEqual({ status: 'elsewhere' });
  });

  it('settles with the result when it sees the other tab’s applied entry', async () => {
    const first = await openTab(server, pulls);
    const second = await openTab(server, pulls);
    const handle = await first.engine.mutate('issue.set_title', { issue_id: ISSUE, title: 'Other tab' });
    await second.engine.push();
    // The next queue read of this tab (here a reload; a pull or rebuild alike) finds it applied, with its result.
    await first.engine.load();

    await expect(handle.settled).resolves.toEqual({ status: 'applied', result: {} });
  });
});
