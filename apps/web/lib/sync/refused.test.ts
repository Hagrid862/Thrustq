import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ApiRequestError } from '../api/error';
import { applyPullChanges, type LocalDatabase, openLocalDatabase, type QueueEntry, readQueue } from '../local-db';
import { ANA, id, pull, rows, upsert, useFreshIndexedDb, WEB, WORKSPACE } from '../local-db/testing';
import { Store } from '../store/store';
import { SyncEngine, type SyncEngineOptions } from './engine';
import { type ManualEnvironment, manualEnvironment } from './environment';
import { processLock } from './lock';
import { ModelServer } from './model-server';
import { shareQueue } from './queue-channel';
import { planDiscard, refusedChangeOf, refusesChange } from './refused';
import { type FakeServer, fakeServer, hurriedClock, refusal } from './testing';

const ISSUE = id('d1');
const NEW_ISSUE = '0193a000-0000-7000-8000-0000000000d9';
const NEW_COMMENT = '0193a000-0000-7000-8000-0000000000e9';

type Tab = { db: LocalDatabase; store: Store; engine: SyncEngine; environment: ManualEnvironment; close: () => void };
let tabs: Tab[] = [];
let server: FakeServer;
let pulls = 0;

async function openTab(options: Partial<SyncEngineOptions> = {}): Promise<Tab> {
  const { db } = await openLocalDatabase(ANA, WORKSPACE);
  const store = new Store();
  const environment = manualEnvironment();
  const engine = new SyncEngine({
    db,
    store,
    userId: ANA,
    workspaceId: WORKSPACE,
    lock: processLock,
    environment,
    pushDelay: null,
    pullInterval: 1e9,
    random: () => 0,
    onRollback: () => {},
    send: server.send,
    sendPull: async () => pull(String(++pulls + 1), []),
    ...options,
  });
  const stopSharing = shareQueue(db, () => void engine.refreshQueue());
  await engine.load();
  const close = () => {
    stopSharing();
    engine.close();
    db.close();
  };
  const tab = { db, store, engine, environment, close };
  tabs.push(tab);
  return tab;
}

async function until(check: () => boolean, turns = 4000): Promise<void> {
  for (let i = 0; i < turns && !check(); i++) await new Promise((resolve) => setImmediate(resolve));
  if (!check()) throw new Error('Timed out');
}

const queued = async (db: LocalDatabase) => (await readQueue(db)).filter((entry) => entry.state === 'pending');
const sentIds = () => server.requests;

beforeEach(async () => {
  useFreshIndexedDb();
  server = fakeServer();
  pulls = 0;
  const { db } = await openLocalDatabase(ANA, WORKSPACE);
  await applyPullChanges(
    db,
    pull('1', [upsert('project', rows.project(WEB, 'WEB')), upsert('issue', rows.issue(ISSUE, WEB, 1))]),
    { resultMarkAtSend: 0 },
  );
  db.close();
});
afterEach(() => {
  for (const tab of tabs) tab.close();
  tabs = [];
});

/** A status change, the creation of an issue with a comment on it, and a comment on the old issue. */
async function queueWork({ engine }: Tab) {
  const status = await engine.mutate('issue.set_status', { issue_id: ISSUE, status: 'done' });
  const create = await engine.mutate('issue.create', { id: NEW_ISSUE, project_id: WEB, title: 'Dark mode flickers' });
  const onNew = await engine.mutate('comment.create', { id: NEW_COMMENT, issue_id: NEW_ISSUE, body: 'Only Safari' });
  const onOld = await engine.mutate('comment.create', {
    id: '0193a000-0000-7000-8000-0000000000ea',
    issue_id: ISSUE,
    body: 'Still here',
  });
  return { status, create, onNew, onOld };
}

describe('a change the server refuses', () => {
  it('is found by sending one at a time, and stops sync with what is ahead of it sent and nothing after it', async () => {
    const tab = await openTab();
    const { status, create, onNew, onOld } = await queueWork(tab);
    server.refuse.add(create.mutationId);

    await expect(tab.engine.push()).resolves.toMatchObject({ status: 'refused' });
    await until(() => tab.engine.getStatus().stopped === 'refused');

    expect(sentIds()).toEqual([
      [status.mutationId, create.mutationId, onNew.mutationId, onOld.mutationId],
      [status.mutationId],
      [create.mutationId],
    ]);
    const { refused, state } = tab.engine.getStatus();
    expect(state).toBe('error');
    expect(refused?.entry.mutation_id).toBe(create.mutationId);
    expect(refused?.dependents.map((entry) => entry.mutation_id)).toEqual([onNew.mutationId]);
    expect(refused?.waiting).toBe(1);
    expect((await queued(tab.db)).map((entry) => entry.mutation_id)).toEqual([
      create.mutationId,
      onNew.mutationId,
      onOld.mutationId,
    ]);
    // Nothing is dropped on the way, however often a push is asked for.
    await tab.engine.push();
    expect(sentIds()).toHaveLength(3);
  });

  it('shows again after a reload, is sent once more, and stays', async () => {
    const first = await openTab();
    const { create } = await queueWork(first);
    server.refuse.add(create.mutationId);
    await first.engine.push();
    first.close();
    server.requests.length = 0;

    const second = await openTab();
    expect(second.engine.getStatus().refused?.entry.mutation_id).toBe(create.mutationId);
    second.engine.start();
    await until(() => second.engine.getStatus().stopped === 'refused');
    expect(sentIds()).toEqual([[create.mutationId]]);
  });

  it('goes on when a reload finds the server takes it after all', async () => {
    const first = await openTab();
    const { create } = await queueWork(first);
    server.refuse.add(create.mutationId);
    await first.engine.push();
    first.close();
    server.refuse.clear();

    const second = await openTab();
    second.engine.start();
    await until(() => second.engine.getStatus().state === 'idle');
    expect(second.engine.getStatus().refused).toBeUndefined();
    expect(await queued(second.db)).toEqual([]);
  });

  it('is discarded with what needs it, and every other change then syncs', async () => {
    const tab = await openTab();
    const { create, onNew, onOld } = await queueWork(tab);
    server.refuse.add(create.mutationId);
    tab.engine.start();
    await until(() => tab.engine.getStatus().stopped === 'refused');

    await expect(tab.engine.discardRefused(create.mutationId, [create.mutationId, onNew.mutationId])).resolves.toBe(
      'discarded',
    );
    await until(() => tab.engine.getStatus().state === 'idle');

    expect(tab.engine.getStatus()).toMatchObject({ stopped: null });
    expect(tab.engine.getStatus().refused).toBeUndefined();
    expect(sentIds().at(-1)).toEqual([onOld.mutationId]);
    expect(await queued(tab.db)).toEqual([]);
    expect(tab.store.row('issue', NEW_ISSUE)).toBeUndefined();
    expect(server.runs.has(create.mutationId)).toBe(false);
    expect(server.runs.has(onNew.mutationId)).toBe(false);
    await expect(create.settled).resolves.toEqual({ status: 'dropped' });
  });

  it('counts what a bulk edit queues behind it as waiting', async () => {
    const tab = await openTab();
    const { create } = await queueWork(tab);
    server.refuse.add(create.mutationId);
    await tab.engine.push();
    expect(tab.engine.getStatus().refused?.waiting).toBe(1);

    await tab.engine.mutateMany([
      { name: 'issue.set_priority', args: { issue_id: ISSUE, priority: 'high' } },
      { name: 'issue.set_status', args: { issue_id: ISSUE, status: 'todo' } },
    ]);
    await until(() => tab.engine.getStatus().refused?.waiting === 3);
  });

  it('sends the text of a save that shares its base with another one, once the refused save is discarded', async () => {
    const model = new ModelServer();
    model.edit('issue.create', { id: ISSUE, project_id: WEB, title: 'Login' });
    let refusedId = '';
    const tab = await openTab({
      send: async (request) => {
        const at = request.mutations.findIndex((mutation) => mutation.mutation_id === refusedId);
        if (at >= 0) throw refusal(at);
        return model.push(request);
      },
    });
    const save = (description: string, base_version: number, over: string) =>
      tab.engine.mutate('issue.set_description', { issue_id: ISSUE, description, base_version }, { over });
    // One tab saves; the other opens the field on that text; the first clears it; then the other writes.
    const first = await save('Steps', 0, '');
    await save('', 1, 'Steps');
    await save('Steps to reproduce', 1, 'Steps');
    refusedId = first.mutationId;
    await tab.engine.push();

    await expect(tab.engine.discardRefused(first.mutationId, [first.mutationId])).resolves.toBe('discarded');
    await tab.engine.push();

    expect(model.visibleRows().get('issue')?.get(ISSUE)).toMatchObject({
      description: 'Steps to reproduce',
      description_version: 1,
    });
    expect(await queued(tab.db)).toEqual([]);
    expect(await tab.db.drafts.count()).toBe(0);
  });

  it('discards nothing when more would go than the person was told', async () => {
    const tab = await openTab();
    const { create } = await queueWork(tab);
    server.refuse.add(create.mutationId);
    await tab.engine.push();

    await expect(tab.engine.discardRefused(create.mutationId, [create.mutationId])).resolves.toBe('changed');
    expect(await queued(tab.db)).toHaveLength(3);
  });

  it('stops the other tabs, and a discard in one lets them all go on', async () => {
    const one = await openTab();
    const two = await openTab();
    two.engine.start();
    await until(() => two.engine.getStatus().state === 'idle');
    const { create, onNew } = await queueWork(one);
    server.refuse.add(create.mutationId);
    one.engine.start();
    await until(() => one.engine.getStatus().stopped === 'refused');
    await until(() => two.engine.getStatus().stopped === 'refused');
    expect(two.engine.getStatus().refused?.dependents).toHaveLength(1);

    await two.engine.discardRefused(create.mutationId, [create.mutationId, onNew.mutationId]);
    await until(() => one.engine.getStatus().state === 'idle' && two.engine.getStatus().state === 'idle');
    expect(one.engine.getStatus().stopped).toBeNull();
    expect(one.engine.getStatus().refused).toBeUndefined();
    expect(one.store.row('issue', NEW_ISSUE)).toBeUndefined();
  });

  it.each([
    ['offline', new ApiRequestError('The connection dropped', { code: 'network_error', status: 0 })],
    ['a 500', new ApiRequestError('Internal server error', { code: 'internal_error', status: 500 })],
    ['a 503', new ApiRequestError('Try again', { code: 'service_unavailable', status: 503 })],
    ['a rate limit', new ApiRequestError('Too many requests', { code: 'rate_limited', status: 429 })],
    ['an expired sign-in', new ApiRequestError('Sign in', { code: 'unauthorized', status: 401 })],
    ['a proxy’s own 400', new ApiRequestError('Bad page', { code: 'invalid_response', status: 400 })],
  ])('is never made of %s', async (_, error) => {
    const tab = await openTab();
    await queueWork(tab);
    server.failWith = error;
    await tab.engine.push();
    await tab.engine.push();
    expect(tab.engine.getStatus().refused).toBeUndefined();
    expect((await queued(tab.db)).some((entry) => entry.refused)).toBe(false);
    expect(await queued(tab.db)).toHaveLength(4);
  });

  it('is not put on a change when the server fails between the refusal and the one sent alone', async () => {
    let calls = 0;
    const tab = await openTab({
      // Two minutes pass between any two looks, so no retry has to be waited for.
      now: hurriedClock(),
      send: async (request, signal) => {
        if (++calls === 1) throw refusal(0);
        if (calls === 2) throw new ApiRequestError('Too many requests', { code: 'rate_limited', status: 429 });
        return server.send(request, signal);
      },
    });
    await queueWork(tab);
    await tab.engine.push();
    expect(tab.engine.getStatus().refused).toBeUndefined();
    await tab.engine.push();
    expect(tab.engine.getStatus().refused).toBeUndefined();
    expect(await queued(tab.db)).toEqual([]);
  });
});

describe('refusesChange', () => {
  const api = (code: 'bad_request' | 'validation_failed', path?: (string | number)[]) =>
    new ApiRequestError('No', { code, status: 400, issues: path ? [{ path, message: 'Invalid' }] : [] });

  it('counts the API’s 400 about the changes, and nothing else', () => {
    expect(refusesChange(api('bad_request'))).toBe(true);
    expect(refusesChange(refusal(3))).toBe(true);
    expect(refusesChange(api('validation_failed'))).toBe(false);
    expect(refusesChange(api('validation_failed', ['client_id']))).toBe(false);
    expect(refusesChange(api('validation_failed', ['mutations']))).toBe(false);
    expect(refusesChange(new Error('No'))).toBe(false);
  });
});

describe('planDiscard', () => {
  let seq = 0;
  const entry = (name: string, args: Record<string, unknown>, more: Partial<QueueEntry> = {}): QueueEntry => ({
    seq: ++seq,
    mutation_id: `m${seq}`,
    name,
    args,
    state: 'pending',
    result: null,
    error_count: 0,
    applied_mark: null,
    ...more,
  });

  it('takes the whole chain that needs a refused creation', () => {
    const queue = [
      entry('issue.create', { id: 'new', project_id: 'p' }),
      entry('comment.create', { id: 'c', issue_id: 'new' }),
      entry('comment.edit', { comment_id: 'c' }),
      entry('issue.create', { id: 'child', project_id: 'p', parent_id: 'new' }),
      entry('issue.set_status', { issue_id: 'child' }),
      entry('issue.set_status', { issue_id: 'other' }),
    ];
    const plan = planDiscard(queue, queue[0]?.mutation_id ?? '');
    expect(plan?.dependents).toEqual(queue.slice(1, 5));
    expect(plan?.waiting).toBe(1);
  });

  it('takes only itself when it creates nothing', () => {
    const queue = [entry('issue.set_title', { issue_id: 'a' }), entry('issue.set_title', { issue_id: 'a' })];
    expect(planDiscard(queue, queue[0]?.mutation_id ?? '')).toMatchObject({ dependents: [], waiting: 1 });
  });

  it('keeps a new issue that only carried a refused new label, without it', () => {
    const queue = [
      entry('label.create', { id: 'l' }),
      entry('issue.add_label', { issue_id: 'a', label_id: 'l' }),
      entry('issue.create', { id: 'n', project_id: 'p', label_ids: ['l', 'kept'] }),
    ];
    const plan = planDiscard(queue, queue[0]?.mutation_id ?? '');
    expect(plan?.dependents).toEqual([queue[1]]);
    expect(plan?.rewritten.map((each) => each.args.label_ids)).toEqual([['kept']]);
  });

  it('writes a later description save against the version the discarded one was written against', () => {
    const queue = [
      entry('issue.set_description', { issue_id: 'a', base_version: 3 }),
      entry('issue.set_description', { issue_id: 'b', base_version: 7 }),
      entry('issue.set_description', { issue_id: 'a', base_version: 4 }),
      entry('issue.set_description', { issue_id: 'a', base_version: 5 }),
    ];
    const plan = planDiscard(queue, queue[0]?.mutation_id ?? '');
    expect(plan?.rewritten.map((each) => each.args.base_version)).toEqual([3, 4]);
    expect(plan?.dependents).toEqual([]);
  });

  it('counts a later save that only puts the old text back as making no version', () => {
    const save = (base_version: number, description: string, more: Partial<QueueEntry> = {}) =>
      entry('issue.set_description', { issue_id: 'a', base_version, description }, more);
    // Refused over "old"; then undone, then written again. The undo changes nothing on the server.
    const queue = [save(3, 'refused', { over: 'old' }), save(4, 'old'), save(5, 'new'), save(6, 'newer')];
    const plan = planDiscard(queue, queue[0]?.mutation_id ?? '');
    expect(plan?.rewritten.map((each) => each.args.base_version)).toEqual([3, 3, 4]);
  });

  it('finds the refused change among what is still waiting', () => {
    const queue = [
      entry('issue.set_title', { issue_id: 'a' }, { state: 'applied' }),
      entry('issue.set_title', { issue_id: 'a' }, { refused: true }),
    ];
    expect(refusedChangeOf(queue)?.entry).toBe(queue[1]);
    expect(refusedChangeOf(queue.slice(0, 1))).toBeNull();
  });
});
