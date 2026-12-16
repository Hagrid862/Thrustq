import { SYNC_LIMITS, type SyncRow } from '@thrustq/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { applyPullChanges, type LocalDatabase, openLocalDatabase, readQueue } from '../local-db';
import { ANA, id, pull, rows, upsert, useFreshIndexedDb, WEB, WORKSPACE } from '../local-db/testing';
import { rowTopic } from '../store/indexes';
import { Store } from '../store/store';
import { SyncEngine } from './engine';
import { processLock } from './lock';
import { type FakeServer, fakeServer } from './testing';

const issueId = (n: number) => id(`3${n.toString(16).padStart(5, '0')}`);
const issues = (count: number): SyncRow<'issue'>[] =>
  Array.from({ length: count }, (_, n) => ({ ...rows.issue(issueId(n + 1), WEB, n + 1), status: 'todo' as const }));

let open: { db: LocalDatabase; engine: SyncEngine }[] = [];

async function seed(count: number) {
  const { db } = await openLocalDatabase(ANA, WORKSPACE);
  await applyPullChanges(
    db,
    pull('1', [upsert('project', rows.project(WEB, 'WEB')), ...issues(count).map((row) => upsert('issue', row))]),
    { resultMarkAtSend: 0 },
  );
  db.close();
}

async function tab(server: FakeServer) {
  const { db } = await openLocalDatabase(ANA, WORKSPACE);
  const store = new Store();
  const engine = new SyncEngine({
    db,
    store,
    userId: ANA,
    workspaceId: WORKSPACE,
    send: (request, signal) => server.send(request, signal),
    sendPull: async () => {
      throw new Error('No pull in these tests');
    },
    lock: processLock,
    pushDelay: null,
  });
  await engine.load();
  open.push({ db, engine });
  return { db, store, engine };
}

const setStatus = (n: number, status: 'done' | 'in_progress' = 'done') =>
  ({ name: 'issue.set_status', args: { issue_id: issueId(n), status } }) as const;

describe('mutateMany', () => {
  let server: FakeServer;
  beforeEach(() => {
    useFreshIndexedDb();
    server = fakeServer();
  });
  afterEach(() => {
    for (const { db, engine } of open) {
      engine.close();
      db.close();
    }
    open = [];
  });

  it('applies every change to the store before its first await, in one update of the store', async () => {
    await seed(3);
    const { store, engine } = await tab(server);
    let updates = 0;
    const topics = [1, 2, 3].map((n) => rowTopic('issue', issueId(n)));
    for (const topic of topics) store.version(topic);
    store.watch({ notify: () => updates++ }, topics);
    const pending = engine.mutateMany([setStatus(1), setStatus(2), setStatus(3)]);
    expect([1, 2, 3].map((n) => store.row('issue', issueId(n))?.status)).toEqual(['done', 'done', 'done']);
    expect(store.layerIds).toHaveLength(3);
    expect(updates).toBe(1);
    await pending;
  });

  it('queues each mutation as an entry of its own, in order, and sends them in one request', async () => {
    await seed(3);
    const { db, engine } = await tab(server);
    const handles = await engine.mutateMany([setStatus(1), setStatus(2), setStatus(3, 'in_progress')]);
    expect((await readQueue(db)).map((entry) => entry.mutation_id)).toEqual(handles.map((h) => h.mutationId));
    expect(await engine.push()).toMatchObject({ status: 'pushed', batches: 1 });
    expect(server.requests).toEqual([handles.map((h) => h.mutationId)]);
    expect((await Promise.all(handles.map((h) => h.settled))).map((o) => o.status)).toEqual([
      'applied',
      'applied',
      'applied',
    ]);
  });

  it('settles a refused mutation as rejected, rolls it back, and keeps the others', async () => {
    await seed(3);
    const { store, engine } = await tab(server);
    const handles = await engine.mutateMany([setStatus(1), setStatus(2), setStatus(3)]);
    server.reject.add(handles[1]?.mutationId as string);
    await engine.push();
    const outcomes = await Promise.all(handles.map((h) => h.settled));
    expect(outcomes.map((outcome) => outcome.status)).toEqual(['applied', 'rejected', 'applied']);
    await expect.poll(() => store.row('issue', issueId(2))?.status).toBe('todo');
    expect([1, 3].map((n) => store.row('issue', issueId(n))?.status)).toEqual(['done', 'done']);
  });

  it('applies nothing when one argument is invalid', async () => {
    await seed(2);
    const { db, store, engine } = await tab(server);
    await expect(
      engine.mutateMany([
        setStatus(1),
        { name: 'issue.set_status', args: { issue_id: issueId(2), status: 'no' as 'done' } },
      ]),
    ).rejects.toThrow();
    expect(store.row('issue', issueId(1))?.status).toBe('todo');
    expect(store.layerIds).toEqual([]);
    expect(await readQueue(db)).toEqual([]);
  });

  it('rolls every change back when the queue write fails', async () => {
    await seed(2);
    const { db, store, engine } = await tab(server);
    db.close();
    await expect(engine.mutateMany([setStatus(1), setStatus(2)])).rejects.toThrow();
    expect([1, 2].map((n) => store.row('issue', issueId(n))?.status)).toEqual(['todo', 'todo']);
    expect(store.layerIds).toEqual([]);
  });

  it('does nothing for no mutation', async () => {
    await seed(1);
    const { db, engine } = await tab(server);
    expect(await engine.mutateMany([])).toEqual([]);
    expect(await readQueue(db)).toEqual([]);
  });

  it('keeps the limit of a request: more mutations go out in the next one of the same push', async () => {
    const count = SYNC_LIMITS.mutationsPerPush + 20;
    await seed(count);
    const { engine } = await tab(server);
    const handles = await engine.mutateMany(Array.from({ length: count }, (_, n) => setStatus(n + 1)));
    expect(await engine.push()).toMatchObject({ status: 'pushed', batches: 2 });
    expect(server.requests.map((request) => request.length)).toEqual([SYNC_LIMITS.mutationsPerPush, 20]);
    expect(server.requests.flat()).toEqual(handles.map((h) => h.mutationId));
  });
});
