import {
  type PushRequest,
  type PushResponse,
  SYNC_LIMITS,
  type SyncRow,
  UNASSIGNED_ISSUE_NUMBER,
} from '@thrustq/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  applyPullChanges,
  type LocalDatabase,
  MAX_ERROR_RESULTS,
  openLocalDatabase,
  readQueue,
  recordPushResults,
  removeMutations,
  uuid7,
} from '../local-db';
import { ANA, id, pull, rows, upsert, useFreshIndexedDb, WEB, WORKSPACE } from '../local-db/testing';
import { Store } from '../store/store';
import { SyncEngine, type SyncEngineOptions } from './engine';
import { processLock } from './lock';
import { type FakeServer, fakeServer, hurriedClock } from './testing';

const ISSUE = id('d1');
const OTHER = id('d2');

type Tab = { db: LocalDatabase; store: Store; engine: SyncEngine };
let tabs: Tab[] = [];

/** A tab: its own connection to the shared database, its own store and engine. Nothing pushes unless told to. */
async function openTab(server: FakeServer, options: Partial<SyncEngineOptions> = {}): Promise<Tab> {
  const { db } = await openLocalDatabase(ANA, WORKSPACE);
  const store = new Store();
  const engine = new SyncEngine({
    db,
    store,
    now: hurriedClock(),
    userId: ANA,
    workspaceId: WORKSPACE,
    send: (request, signal) => server.send(request, signal),
    sendPull: async () => {
      throw new Error('No pull in these tests');
    },
    lock: processLock,
    pushDelay: null,
    ...options,
  });
  await engine.load();
  const tab = { db, store, engine };
  tabs.push(tab);
  return tab;
}

/** Closes a tab the way a browser does: no cleanup runs, the connection just goes. */
function killTab(tab: Tab): void {
  tab.db.close();
  tabs = tabs.filter((other) => other !== tab);
}

/** The confirmed copy: project WEB with issues WEB-1 and WEB-2. */
async function seed(extraIssues: SyncRow<'issue'>[] = []): Promise<void> {
  const { db } = await openLocalDatabase(ANA, WORKSPACE);
  await applyPullChanges(
    db,
    pull('1', [
      upsert('project', rows.project(WEB, 'WEB')),
      upsert('issue', rows.issue(ISSUE, WEB, 1)),
      upsert('issue', rows.issue(OTHER, WEB, 2)),
      ...extraIssues.map((row) => upsert('issue', row)),
    ]),
    { resultMarkAtSend: 0 },
  );
  db.close();
}

const queued = async (db: LocalDatabase) =>
  (await readQueue(db)).map(({ name, state, error_count }) => ({ name, state, error_count }));

describe('the sync engine', () => {
  let server: FakeServer;
  beforeEach(async () => {
    useFreshIndexedDb();
    server = fakeServer();
    await seed();
  });
  afterEach(() => {
    for (const tab of tabs) {
      tab.engine.close();
      tab.db.close();
    }
    tabs = [];
    vi.unstubAllGlobals();
  });

  describe('mutate', () => {
    it('applies an offline mutation to the store before the first await, then queues it', async () => {
      const { store, db, engine } = await openTab(server);
      const pending = engine.mutate('issue.set_status', { issue_id: ISSUE, status: 'done' });
      expect(store.row('issue', ISSUE)?.status).toBe('done');
      expect(store.confirmed.issue.get(ISSUE)?.status).toBe('todo');
      const { mutationId } = await pending;
      expect(await readQueue(db)).toMatchObject([
        { mutation_id: mutationId, name: 'issue.set_status', args: { issue_id: ISSUE, status: 'done' } },
      ]);
    });

    it('queues the arguments as the shared schema parses them, and refuses bad ones without queueing', async () => {
      const { db, engine } = await openTab(server);
      await engine.mutate('issue.set_title', { issue_id: ISSUE, title: '  Trimmed  ' });
      expect((await readQueue(db))[0]?.args).toEqual({ issue_id: ISSUE, title: 'Trimmed' });
      await expect(engine.mutate('issue.set_status', { issue_id: ISSUE, status: 'nope' as 'done' })).rejects.toThrow();
      await expect(engine.mutate('nope' as 'issue.set_status', { issue_id: ISSUE, status: 'done' })).rejects.toThrow(
        'Unknown mutation',
      );
      expect(await readQueue(db)).toHaveLength(1);
    });

    it('shows a new issue as WEB-? until the result brings its number', async () => {
      const { store, engine } = await openTab(server);
      const issueId = uuid7();
      const { settled } = await engine.mutate('issue.create', { id: issueId, project_id: WEB, title: 'Dark mode' });
      expect(store.row('issue', issueId)?.number).toBe(UNASSIGNED_ISSUE_NUMBER);
      expect(store.unique('issueByNumber', `${WEB}:${UNASSIGNED_ISSUE_NUMBER}`)).toBeUndefined();

      await engine.push();
      expect(await settled).toEqual({ status: 'applied', result: { number: 1 } });
      expect(store.row('issue', issueId)?.number).toBe(1);
      expect(store.unique('issueByNumber', `${WEB}:1`)).toBe(issueId);
    });

    it('tells that the server made an issue without the estimate it was given', async () => {
      const send = server.send;
      server.send = async (request, signal) => {
        const response = (await send(request, signal)) as Extract<PushResponse, { type: 'results' }>;
        return {
          ...response,
          results: response.results.map((result) =>
            result.status === 'applied' ? { ...result, result: { ...result.result, estimate_dropped: true } } : result,
          ),
        };
      };
      const onRollback = vi.fn();
      const { store, engine } = await openTab(server, { onRollback });
      const issueId = uuid7();
      await engine.mutate('issue.create', { id: issueId, project_id: WEB, title: 'Sized', estimate: 3 });
      await engine.push();
      expect(store.row('issue', issueId)).toMatchObject({ number: 1, estimate: null });
      expect(onRollback).toHaveBeenCalledWith([
        expect.objectContaining({ reason: { kind: 'estimate_dropped' }, issue: { id: issueId, key: 'WEB-1' } }),
      ]);
    });

    it('does not apply an online mutation optimistically, only queues it', async () => {
      const { store, db, engine } = await openTab(server);
      await engine.mutate('issue.move', { issue_id: ISSUE, project_id: id('c2') });
      expect(store.row('issue', ISSUE)?.project_id).toBe(WEB);
      expect(store.layerIds).toEqual([]);
      expect(await queued(db)).toEqual([{ name: 'issue.move', state: 'pending', error_count: 0 }]);
    });

    it('rolls the optimistic change back when the queue write fails', async () => {
      const { store, db, engine } = await openTab(server);
      db.close();
      await expect(engine.mutate('issue.set_status', { issue_id: ISSUE, status: 'done' })).rejects.toThrow();
      expect(store.row('issue', ISSUE)?.status).toBe('todo');
      expect(store.layerIds).toEqual([]);
    });

    it('pushes on its own shortly after a change', async () => {
      const { db, engine } = await openTab(server, { pushDelay: 0 });
      await engine.mutate('issue.set_status', { issue_id: ISSUE, status: 'done' });
      await expect.poll(async () => (await queued(db))[0]?.state).toBe('applied');
      expect(server.requests).toHaveLength(1);
    });
  });

  describe('the queue', () => {
    it('survives a reload: the changes are visible again from the first frame and pushed in order', async () => {
      const first = await openTab(server);
      const issueId = uuid7();
      await first.engine.mutate('issue.create', { id: issueId, project_id: WEB, title: 'Offline' });
      await first.engine.mutate('comment.create', { id: uuid7(), issue_id: issueId, body: 'Written offline' });
      await first.engine.mutate('issue.set_priority', { issue_id: ISSUE, priority: 'urgent' });
      killTab(first);

      const second = await openTab(server);
      expect(second.store.status).toBe('ready');
      expect(second.store.row('issue', issueId)?.title).toBe('Offline');
      expect(second.store.groupIds('commentsByIssue', issueId)).toHaveLength(1);
      expect(second.store.row('issue', ISSUE)?.priority).toBe('urgent');

      expect(await second.engine.push()).toEqual({ status: 'pushed', batches: 1 });
      const names = (await readQueue(second.db)).map((entry) => entry.name);
      expect(names).toEqual(['issue.create', 'comment.create', 'issue.set_priority']);
      expect(server.requests).toHaveLength(1);
      expect(server.requests[0]).toEqual((await readQueue(second.db)).map((entry) => entry.mutation_id));
    });

    it('survives a tab closed mid-push, and the push after it applies everything once', async () => {
      const first = await openTab(server);
      await first.engine.mutate('issue.set_status', { issue_id: ISSUE, status: 'in_review' });
      const issueId = uuid7();
      await first.engine.mutate('issue.create', { id: issueId, project_id: WEB, title: 'Mid-push' });
      let release = () => {};
      server.gate = new Promise((resolve) => {
        release = resolve;
      });
      void first.engine.push();
      await expect.poll(() => server.requests.length).toBe(1);
      killTab(first);
      // The server finishes the request the closed tab never hears about.
      release();
      server.gate = null;

      const second = await openTab(server);
      expect(await queued(second.db)).toEqual([
        { name: 'issue.set_status', state: 'pending', error_count: 0 },
        { name: 'issue.create', state: 'pending', error_count: 0 },
      ]);
      expect(second.store.row('issue', ISSUE)?.status).toBe('in_review');

      await second.engine.push();
      expect([...server.runs.values()]).toEqual([1, 1]);
      expect(await queued(second.db)).toEqual([
        { name: 'issue.set_status', state: 'applied', error_count: 0 },
        { name: 'issue.create', state: 'applied', error_count: 0 },
      ]);
      expect(second.store.row('issue', issueId)?.number).toBe(1);
    });

    it('keeps the queue and the view intact when a push fails', async () => {
      const { db, store, engine } = await openTab(server, {
        send: () => Promise.reject(new Error('offline')),
      });
      await engine.mutate('issue.set_status', { issue_id: ISSUE, status: 'done' });
      const before = await readQueue(db);
      const outcome = await engine.push();
      expect(outcome).toMatchObject({ status: 'failed', batches: 0 });
      expect(await readQueue(db)).toEqual(before);
      expect(store.row('issue', ISSUE)?.status).toBe('done');
    });

    it('treats results that are not the answer to the mutations sent as a failed push', async () => {
      const { db, engine } = await openTab(server, {
        send: async (request: PushRequest) => ({
          type: 'results',
          results: request.mutations
            .toReversed()
            .map(({ mutation_id }) => ({ mutation_id, status: 'applied', result: {} })),
        }),
      });
      await engine.mutate('issue.set_status', { issue_id: ISSUE, status: 'done' });
      await engine.mutate('issue.set_status', { issue_id: OTHER, status: 'done' });
      expect(await engine.push()).toMatchObject({ status: 'failed' });
      expect((await queued(db)).map((entry) => entry.state)).toEqual(['pending', 'pending']);
    });

    it('treats an answer with no results as a failed push and does not send the batch again', async () => {
      let requests = 0;
      const { db, engine } = await openTab(server, {
        send: async () => {
          requests++;
          return { type: 'results', results: [] };
        },
      });
      await engine.mutate('issue.set_status', { issue_id: ISSUE, status: 'done' });
      const before = await readQueue(db);
      expect(await engine.push()).toMatchObject({ status: 'failed', batches: 0 });
      expect(requests).toBe(1);
      expect(await readQueue(db)).toEqual(before);
    });

    it('stops at upgrade_required and keeps the queue', async () => {
      let asked: number | null = null;
      const { db, engine } = await openTab(server, {
        send: async () => ({ type: 'upgrade_required', min_protocol_version: 2 }),
        onUpgradeRequired: (version) => {
          asked = version;
        },
      });
      await engine.mutate('issue.set_status', { issue_id: ISSUE, status: 'done' });
      expect(await engine.push()).toEqual({ status: 'upgrade_required', batches: 0 });
      expect(asked).toBe(2);
      expect(await queued(db)).toEqual([{ name: 'issue.set_status', state: 'pending', error_count: 0 }]);
    });
  });

  describe('push', () => {
    it('sends pending entries oldest first, at most 100 per request, never an applied one again', async () => {
      const { db, engine } = await openTab(server);
      for (let i = 0; i < 150; i++) await engine.mutate('issue.set_title', { issue_id: ISSUE, title: `Title ${i}` });
      expect(await engine.push()).toEqual({ status: 'pushed', batches: 2 });
      const order = (await readQueue(db)).map((entry) => entry.mutation_id);
      expect(server.requests.map((request) => request.length)).toEqual([100, 50]);
      expect(server.requests.flat()).toEqual(order);
      expect(await engine.push()).toEqual({ status: 'idle' });
      expect(server.requests).toHaveLength(2);
    });

    it('keeps each request under the push size limit', async () => {
      const { engine } = await openTab(server);
      const body = 'a'.repeat(100_000);
      for (let n = 0; n < 15; n++) await engine.mutate('comment.create', { id: uuid7(), issue_id: ISSUE, body });
      const sizes: number[] = [];
      const sending = server.send;
      server.send = (request, signal) => {
        sizes.push(new TextEncoder().encode(JSON.stringify(request)).length);
        return sending(request, signal);
      };
      expect(await engine.push()).toMatchObject({ status: 'pushed', batches: 2 });
      expect(sizes.every((size) => size <= SYNC_LIMITS.pushBytes)).toBe(true);
      expect(server.requests.flat()).toHaveLength(15);
    });

    it('runs one push at a time and pushes again for changes made during one', async () => {
      const { db, engine } = await openTab(server);
      await engine.mutate('issue.set_status', { issue_id: ISSUE, status: 'done' });
      let release = () => {};
      server.gate = new Promise((resolve) => {
        release = resolve;
      });
      const first = engine.push();
      await expect.poll(() => server.requests.length).toBe(1);
      await engine.mutate('issue.set_status', { issue_id: OTHER, status: 'done' });
      expect(engine.push()).toBe(first);
      server.gate = null;
      release();
      await first;
      await expect.poll(async () => (await queued(db)).every((entry) => entry.state === 'applied')).toBe(true);
      expect(server.requests.map((request) => request.length)).toEqual([1, 1]);
    });
  });

  describe('results', () => {
    it('leaves the local copy correct after a duplicated push: the replayed result is applied once', async () => {
      const { db, store, engine } = await openTab(server);
      const issueId = uuid7();
      await engine.mutate('issue.create', { id: issueId, project_id: WEB, title: 'Twice' });
      await engine.mutate('issue.set_status', { issue_id: issueId, status: 'todo' });
      server.loseResponses = 1;

      expect(await engine.push()).toMatchObject({ status: 'failed' });
      expect(store.row('issue', issueId)?.number).toBe(UNASSIGNED_ISSUE_NUMBER);
      expect(await engine.push()).toEqual({ status: 'pushed', batches: 1 });

      expect(server.requests).toHaveLength(2);
      expect(server.requests[1]).toEqual(server.requests[0]);
      expect([...server.runs.values()]).toEqual([1, 1]);
      expect(store.rows('issue').filter((row) => row.id === issueId)).toHaveLength(1);
      expect(store.row('issue', issueId)).toMatchObject({ number: 1, status: 'todo', title: 'Twice' });
      expect(await queued(db)).toEqual([
        { name: 'issue.create', state: 'applied', error_count: 0 },
        { name: 'issue.set_status', state: 'applied', error_count: 0 },
      ]);
    });

    it('keeps the first result when the same answer is stored twice', async () => {
      const { db, engine } = await openTab(server);
      const { mutationId } = await engine.mutate('issue.create', { id: uuid7(), project_id: WEB, title: 'Once' });
      const applied = { mutation_id: mutationId, status: 'applied' as const, result: { number: 4 } };
      const first = await recordPushResults(db, [applied]);
      const again = await recordPushResults(db, [{ ...applied, result: { number: 5 } }]);
      expect(first.applied).toHaveLength(1);
      expect(again).toMatchObject({ applied: [], ignored: [mutationId] });
      expect((await readQueue(db))[0]).toMatchObject({ state: 'applied', result: { number: 4 }, applied_mark: 1 });
    });

    it('removes a rejected mutation from the queue and the view, and keeps the rest', async () => {
      const { db, store, engine } = await openTab(server);
      const rejected = await engine.mutate('issue.set_status', { issue_id: ISSUE, status: 'done' });
      await engine.mutate('issue.set_priority', { issue_id: ISSUE, priority: 'high' });
      server.reject.add(rejected.mutationId);

      expect(await engine.push()).toEqual({ status: 'pushed', batches: 1 });
      expect(await rejected.settled).toEqual({ status: 'rejected', code: 'not_found', message: 'Not found' });
      expect(store.row('issue', ISSUE)).toMatchObject({ status: 'todo', priority: 'high' });
      expect(await queued(db)).toEqual([{ name: 'issue.set_priority', state: 'applied', error_count: 0 }]);
    });

    it('reports an onResults that throws, without calling the stored results a failed push', async () => {
      const report = vi.fn();
      vi.stubGlobal('reportError', report);
      const bug = new Error('A bug in the callback');
      const { db, engine } = await openTab(server, {
        onResults: () => {
          throw bug;
        },
      });
      const { settled } = await engine.mutate('issue.set_status', { issue_id: ISSUE, status: 'done' });

      expect(await engine.push()).toEqual({ status: 'pushed', batches: 1, callbackError: bug });
      expect(report).toHaveBeenCalledExactlyOnceWith(bug);
      expect(await settled).toEqual({ status: 'applied', result: {} });
      expect(await queued(db)).toEqual([{ name: 'issue.set_status', state: 'applied', error_count: 0 }]);
    });

    it('still reports the push as pushed where there is no global reportError', async () => {
      vi.stubGlobal('reportError', undefined);
      const log = vi.spyOn(console, 'error').mockImplementation(() => {});
      const bug = new Error('A bug in the callback');
      const { engine } = await openTab(server, {
        onResults: () => {
          throw bug;
        },
      });
      await engine.mutate('issue.set_status', { issue_id: ISSUE, status: 'done' });

      expect(await engine.push()).toEqual({ status: 'pushed', batches: 1, callbackError: bug });
      expect(log).toHaveBeenCalledExactlyOnceWith(bug);
      log.mockRestore();
    });

    it('keeps a mutation with an error result at the head, and drops it after five in a row', async () => {
      const { db, store, engine } = await openTab(server);
      const failing = await engine.mutate('issue.set_status', { issue_id: ISSUE, status: 'done' });
      await engine.mutate('issue.set_priority', { issue_id: ISSUE, priority: 'high' });
      server.failures.set(failing.mutationId, MAX_ERROR_RESULTS);

      for (let attempt = 1; attempt < MAX_ERROR_RESULTS; attempt++) {
        expect(await engine.push()).toEqual({ status: 'retry', batches: 1 });
        expect(await queued(db)).toEqual([
          { name: 'issue.set_status', state: 'pending', error_count: attempt },
          { name: 'issue.set_priority', state: 'pending', error_count: 0 },
        ]);
        expect(store.row('issue', ISSUE)?.status).toBe('done');
      }
      expect(await engine.push()).toEqual({ status: 'pushed', batches: 2 });
      expect(await failing.settled).toEqual({ status: 'dropped' });
      expect(store.row('issue', ISSUE)).toMatchObject({ status: 'todo', priority: 'high' });
      expect(await queued(db)).toEqual([{ name: 'issue.set_priority', state: 'applied', error_count: 0 }]);
    });
  });

  describe('a watched comment', () => {
    it('is not reported by a closed engine, so nothing is taken for refused', async () => {
      const { db, engine } = await openTab(server);
      const { mutationId } = await engine.mutate('comment.create', { id: id('c9'), issue_id: ISSUE, body: 'Hello' });
      const early = vi.fn();
      const stop = engine.watchComment(id('c9'), early);
      await vi.waitFor(() => expect(early).toHaveBeenCalledWith('queued'));

      engine.close();
      const late = vi.fn();
      const stopLate = engine.watchComment(id('c9'), late);
      await removeMutations(db, [mutationId]);
      // Time for a watcher to hear of the change.
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(early).not.toHaveBeenCalledWith('gone');
      expect(late).not.toHaveBeenCalled();
      stop();
      stopLate();
    });
  });

  describe('two tabs', () => {
    it('never push the same mutation twice', async () => {
      const a = await openTab(server);
      const b = await openTab(server);
      await a.engine.mutate('issue.set_status', { issue_id: ISSUE, status: 'done' });
      await b.engine.mutate('issue.set_status', { issue_id: OTHER, status: 'done' });
      await a.engine.mutate('issue.set_priority', { issue_id: ISSUE, priority: 'low' });

      const outcomes = await Promise.all([a.engine.push(), b.engine.push()]);
      expect(outcomes).toEqual([{ status: 'pushed', batches: 1 }, { status: 'idle' }]);
      expect(server.requests).toHaveLength(1);
      expect(server.requests[0]).toEqual((await readQueue(a.db)).map((entry) => entry.mutation_id));
      expect((await queued(b.db)).every((entry) => entry.state === 'applied')).toBe(true);
    });
  });

  it('shows an optimistic change in under 100 ms with 1,000 issues', async () => {
    const issues = Array.from({ length: 1_000 }, (_, i) => ({
      ...rows.issue(id(`1${i.toString(16).padStart(5, '0')}`), WEB, i + 3),
      status: i % 2 === 0 ? ('todo' as const) : ('in_progress' as const),
    }));
    await seed(issues);
    const { store, engine } = await openTab(server);
    expect(store.rows('issue')).toHaveLength(1_002);
    const target = issues[500]?.id as string;
    // Warm the group index the list reads, as a rendered list would.
    store.groupIds('issuesByProjectStatus', `${WEB}:done`);

    const start = performance.now();
    const pending = engine.mutate('issue.set_status', { issue_id: target, status: 'done' });
    const visible = store.row('issue', target)?.status === 'done';
    const elapsed = performance.now() - start;
    await pending;

    console.info(`1,000 issues: optimistic change visible in ${elapsed.toFixed(1)} ms`);
    expect(visible).toBe(true);
    expect(store.groupIds('issuesByProjectStatus', `${WEB}:done`)).toContain(target);
    expect(elapsed).toBeLessThan(100);
  });
});
