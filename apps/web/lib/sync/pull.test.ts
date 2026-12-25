import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ApiRequestError } from '../api/error';
import { getSyncState, type LocalDatabase, openLocalDatabase, readQueue } from '../local-db';
import {
  ANA,
  id,
  OPS,
  pull,
  remove,
  rows,
  SEC,
  TEAM,
  upsert,
  useFreshIndexedDb,
  WEB,
  WORKSPACE,
} from '../local-db/testing';
import { projectViewState } from '../project/view-state';
import { Store } from '../store/store';
import { type PullOutcome, SyncEngine, type SyncEngineOptions } from './engine';
import { manualEnvironment } from './environment';
import { processLock, type SyncLock } from './lock';
import { showRollbackNotices } from './rollbacks';
import { type FakePulls, type FakeServer, fakePulls, fakeServer } from './testing';

const ISSUE = id('d1');
const SEC_ISSUE = id('d2');
const OPS_ISSUE = id('d3');

/** Ana's first sync: team Web with projects WEB and SEC, one issue each, and references between them. */
const firstSync = pull(
  '1',
  [
    upsert('workspace', rows.workspace()),
    upsert('team', rows.team()),
    upsert('team_member', rows.teamMember(id('b3'))),
    upsert('project', rows.project(WEB, 'WEB')),
    upsert('project', rows.project(SEC, 'SEC')),
    upsert('project_member', rows.projectMember(id('c5'), SEC)),
    upsert('issue', rows.issue(ISSUE, WEB, 1)),
    upsert('issue', rows.issue(SEC_ISSUE, SEC, 1)),
    upsert('issue_alias', rows.alias(id('d5'), ISSUE, WEB, 1)),
    // WEB-1 was SEC-2 once: an alias and an Activity reference that name SEC.
    upsert('issue_alias', rows.alias(id('d6'), ISSUE, SEC, 2)),
    upsert('activity_event', rows.event(id('d8'), ISSUE)),
    upsert('activity_event_ref', rows.eventRef(id('d9'), id('d8'), SEC)),
    upsert('comment', rows.comment(id('e1'), SEC_ISSUE)),
    upsert('activity_event', rows.event(id('da'), SEC_ISSUE)),
  ],
  { bootstrap: { workspace: true, teams: [TEAM], projects: [WEB, SEC] } },
);

type Tab = { db: LocalDatabase; store: Store; engine: SyncEngine; outcomes: PullOutcome[] };
let tabs: Tab[] = [];

async function openTab(server: FakeServer, pulls: FakePulls, options: Partial<SyncEngineOptions> = {}): Promise<Tab> {
  const { db } = await openLocalDatabase(ANA, WORKSPACE);
  const store = new Store();
  const outcomes: PullOutcome[] = [];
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
    onPull: (outcome) => outcomes.push(outcome),
    ...options,
  });
  await engine.load();
  const tab = { db, store, engine, outcomes };
  tabs.push(tab);
  return tab;
}

/** Waits until `check` holds, polling: for the loop, which runs on its own. */
async function until(check: () => boolean, timeout = 2000): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeout) throw new Error('Timed out');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('pull', () => {
  let server: FakeServer;
  let pulls: FakePulls;
  beforeEach(() => {
    useFreshIndexedDb();
    server = fakeServer();
    pulls = fakePulls();
  });
  afterEach(() => {
    for (const tab of tabs) {
      tab.engine.close();
      tab.db.close();
    }
    tabs = [];
  });

  it('bootstraps a first sync: cursor null and nothing held, then every row, the cursor and the held sets', async () => {
    const { db, store, engine } = await openTab(server, pulls);
    pulls.answer(firstSync);
    expect(await engine.pull()).toEqual({ status: 'pulled', cursor: '1', resets: 0, removedMutationIds: [] });

    expect(pulls.requests).toEqual([
      { protocol_version: 1, workspace_id: WORKSPACE, cursor: null, held: { teams: [], projects: [] } },
    ]);
    expect(store.row('issue', ISSUE)?.project_id).toBe(WEB);
    expect(store.row('activity_event_ref', id('d9'))).toBeDefined();
    expect(await db.issue.count()).toBe(2);
    expect(await getSyncState(db)).toMatchObject({ cursor: '1', held: { teams: [TEAM], projects: [WEB, SEC] } });
  });

  it('pulls incrementally from the stored cursor and held sets', async () => {
    const { db, store, engine } = await openTab(server, pulls);
    pulls.answer(firstSync, pull('2', [upsert('issue', { ...rows.issue(ISSUE, WEB, 1), status: 'in_progress' })]));
    await engine.pull();
    await engine.pull();

    expect(pulls.requests[1]).toEqual({
      protocol_version: 1,
      workspace_id: WORKSPACE,
      cursor: '1',
      held: { teams: [TEAM], projects: [WEB, SEC] },
    });
    expect(store.row('issue', ISSUE)?.status).toBe('in_progress');
    expect((await db.issue.get(ISSUE))?.status).toBe('in_progress');
    expect((await getSyncState(db)).cursor).toBe('2');
  });

  it('purges a lost project with everything in it and every reference to it, and bootstraps a new one', async () => {
    const { db, store, engine } = await openTab(server, pulls);
    pulls.answer(
      firstSync,
      pull('2', [upsert('project', rows.project(OPS, 'OPS')), upsert('issue', rows.issue(OPS_ISSUE, OPS, 1))], {
        purge: { projects: [SEC] },
        bootstrap: { projects: [OPS] },
      }),
    );
    await engine.pull();
    await engine.pull();

    for (const [entity, rowId] of [
      ['project', SEC],
      ['project_member', id('c5')],
      ['issue', SEC_ISSUE],
      ['comment', id('e1')],
      ['activity_event', id('da')],
      ['issue_alias', id('d6')],
      ['activity_event_ref', id('d9')],
    ] as const) {
      expect(store.row(entity, rowId), `${entity} ${rowId}`).toBeUndefined();
      expect(await db[entity].get(rowId), `${entity} ${rowId} on disk`).toBeUndefined();
    }
    // The issue that only referenced SEC stays, with its own Activity.
    expect(store.row('issue', ISSUE)).toBeDefined();
    expect(store.row('activity_event', id('d8'))).toBeDefined();
    expect(store.row('issue', OPS_ISSUE)?.project_id).toBe(OPS);
    expect((await getSyncState(db)).held).toEqual({ teams: [TEAM], projects: [WEB, OPS] });
  });

  it('tells a comment lost with its purged issue (access) from one deleted on its own', async () => {
    const toasts: string[] = [];
    const onRollback: SyncEngineOptions['onRollback'] = (batch) =>
      showRollbackNotices(batch, (text) => {
        toasts.push(text);
        return text;
      });
    const { engine } = await openTab(server, pulls, { onRollback });
    await engine.mutate('comment.edit', { comment_id: id('e1'), body: 'Edited' });
    // The comment's issue is purged, and its comment goes with it.
    pulls.answer(firstSync, pull('2', [], { purge: { projects: [SEC] } }));
    await engine.pull();
    await engine.pull();
    expect(toasts).toEqual(['Couldn’t save SEC-1: you no longer have access.']);
  });

  it('says a comment was deleted when only the comment is gone and its issue stays', async () => {
    const toasts: string[] = [];
    const { engine } = await openTab(server, pulls, {
      onRollback: (batch) =>
        showRollbackNotices(batch, (text) => {
          toasts.push(text);
          return text;
        }),
    });
    await engine.mutate('comment.edit', { comment_id: id('e1'), body: 'Edited' });
    pulls.answer(firstSync, pull('2', [remove('comment', id('e1'))]));
    await engine.pull();
    await engine.pull();
    expect(toasts).toEqual(['Couldn’t save SEC-1: this comment was deleted.']);
  });

  it('takes the rows under an issue along with its delete', async () => {
    const { store, engine } = await openTab(server, pulls);
    pulls.answer(firstSync, pull('2', [remove('issue', SEC_ISSUE)]));
    await engine.pull();
    await engine.pull();
    expect(store.row('comment', id('e1'))).toBeUndefined();
    expect(store.row('activity_event', id('da'))).toBeUndefined();
  });

  it('rebases: pending optimistic changes stay visible on top of the new confirmed copy', async () => {
    const { db, store, engine } = await openTab(server, pulls);
    pulls.answer(firstSync);
    await engine.pull();
    await engine.mutate('issue.set_status', { issue_id: ISSUE, status: 'done' });

    pulls.answer(pull('2', [upsert('issue', { ...rows.issue(ISSUE, WEB, 1), title: 'Renamed by Ben' })]));
    await engine.pull();

    expect(store.row('issue', ISSUE)).toMatchObject({ title: 'Renamed by Ben', status: 'done' });
    expect(store.confirmed.issue.get(ISSUE)?.status).toBe('todo');
    expect((await readQueue(db)).map((entry) => entry.state)).toEqual(['pending']);
  });

  it('removes an applied entry with the first pull sent after its result, not before', async () => {
    const { db, store, engine } = await openTab(server, pulls);
    pulls.answer(firstSync);
    await engine.pull();
    const { mutationId } = await engine.mutate('issue.set_status', { issue_id: ISSUE, status: 'done' });

    // Sent before the result arrived: the entry stays.
    let release: () => void = () => {};
    pulls.answer(async () => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return pull('2', []);
    });
    const early = engine.pull();
    await until(() => pulls.requests.length === 2);
    const marked = engine.push();
    release();
    expect(await early).toMatchObject({ status: 'pulled', removedMutationIds: [] });
    await marked;
    expect(store.layerIds).toEqual([mutationId]);

    pulls.answer(pull('3', [upsert('issue', { ...rows.issue(ISSUE, WEB, 1), status: 'done' })]));
    expect(await engine.pull()).toMatchObject({ status: 'pulled', removedMutationIds: [mutationId] });
    expect(store.layerIds).toEqual([]);
    expect(store.row('issue', ISSUE)?.status).toBe('done');
    expect(await readQueue(db)).toEqual([]);
  });

  it('runs a pull between two pushes, never during one', async () => {
    const { engine } = await openTab(server, pulls);
    pulls.answer(firstSync);
    await engine.pull();
    const log: string[] = [];
    const send = server.send;
    server.send = async (request, signal) => {
      log.push('push start');
      await sleep(20);
      const response = await send(request, signal);
      log.push('push end');
      return response;
    };
    pulls.answer(() => {
      log.push('pull');
      return pull('2', []);
    });

    await engine.mutate('issue.set_status', { issue_id: ISSUE, status: 'done' });
    const first = engine.push();
    await until(() => log.length > 0);
    // Asked for while the push runs: it waits for the lock.
    const between = engine.pull();
    await first;
    // The second push is asked for before the pull got its answer: it waits for the pull.
    await engine.mutate('issue.set_status', { issue_id: ISSUE, status: 'in_progress' });
    const second = engine.push();
    await between;
    await second;

    expect(log).toEqual(['push start', 'push end', 'pull', 'push start', 'push end']);
  });

  it('leaves the local copy, the cursor and the store as they were when a pull fails', async () => {
    const { db, store, engine } = await openTab(server, pulls);
    pulls.answer(firstSync);
    await engine.pull();
    const before = { state: await getSyncState(db), issues: await db.issue.toArray(), visible: store.visible.issue };

    pulls.answer(new Error('offline'), { type: 'changes', cursor: '2' }, () => {
      throw new Error('500');
    });
    for (let i = 0; i < 3; i++) expect(await engine.pull()).toMatchObject({ status: 'failed', resets: 0 });
    pulls.answer(pull('2', [remove('issue', ISSUE)]));
    await engine.pull();
    expect(pulls.requests.slice(1).map((request) => request.cursor)).toEqual(['1', '1', '1', '1']);

    // And a pull that fails while writing (the database closed) writes nothing either.
    pulls.answer(pull('3', [remove('issue', SEC_ISSUE)]));
    expect(before.issues).toHaveLength(2);
    const stateBefore = await getSyncState(db);
    db.close();
    expect(await engine.pull()).toMatchObject({ status: 'failed' });
    const reopened = (await openLocalDatabase(ANA, WORKSPACE)).db;
    expect(await getSyncState(reopened)).toEqual(stateBefore);
    expect(await reopened.issue.get(SEC_ISSUE)).toBeDefined();
    expect(store.row('issue', SEC_ISSUE)).toBeDefined();
    reopened.close();
    expect(before.state.cursor).toBe('1');
  });

  it('handles reset: deletes the confirmed copy at once, keeps the queue, and pulls again from scratch', async () => {
    const { db, store, engine } = await openTab(server, pulls);
    pulls.answer(firstSync);
    await engine.pull();
    await engine.mutate('issue.set_status', { issue_id: ISSUE, status: 'done' });
    const { clientId } = await getSyncState(db);

    let seenBetween: unknown = null;
    pulls.answer({ type: 'reset', reason: 'cursor_ahead' }, async () => {
      seenBetween = { issues: await db.issue.count(), visible: store.row('issue', SEC_ISSUE) };
      return firstSync;
    });
    expect(await engine.pull()).toEqual({ status: 'pulled', cursor: '1', resets: 1, removedMutationIds: [] });

    expect(pulls.requests.slice(1).map(({ cursor, held }) => ({ cursor, held }))).toEqual([
      { cursor: '1', held: { teams: [TEAM], projects: [WEB, SEC] } },
      { cursor: null, held: { teams: [], projects: [] } },
    ]);
    expect(seenBetween).toEqual({ issues: 0, visible: undefined });
    expect(store.row('issue', ISSUE)?.status).toBe('done');
    expect((await readQueue(db)).map((entry) => entry.state)).toEqual(['pending']);
    expect((await getSyncState(db)).clientId).toBe(clientId);
  });

  it('treats cursor_expired like any reset, and keeps nothing when the follow-up pull fails', async () => {
    const { db, store, engine } = await openTab(server, pulls);
    pulls.answer(firstSync);
    await engine.pull();
    await engine.mutate('issue.set_title', { issue_id: ISSUE, title: 'Mine' });

    pulls.answer({ type: 'reset', reason: 'cursor_expired' });
    expect(await engine.pull()).toMatchObject({ status: 'failed', resets: 1 });
    expect(await db.issue.count()).toBe(0);
    expect(store.row('issue', SEC_ISSUE)).toBeUndefined();
    expect(await getSyncState(db)).toMatchObject({ cursor: null, held: { teams: [], projects: [] } });
    expect(await readQueue(db)).toHaveLength(1);

    pulls.answer(firstSync);
    await engine.pull();
    expect(pulls.requests.at(-1)?.cursor).toBeNull();
    expect(store.row('issue', ISSUE)?.title).toBe('Mine');
  });

  describe('a copy from an API from before team statuses', () => {
    const status = {
      id: id('f1'),
      workspace_id: WORKSPACE,
      team_id: TEAM,
      category: 'todo' as const,
      name: 'Todo',
      color: null,
      position: 0,
      created_at: '2026-07-18T12:00:00.000Z',
      updated_at: '2026-07-18T12:00:00.000Z',
    };
    const added = { ...status, id: id('f2'), name: 'Pairing', position: 1 };
    const complete = pull('3', [...firstSync.changes, upsert('team_status', status), upsert('team_status', added)], {
      bootstrap: { workspace: true, teams: [TEAM], projects: [WEB, SEC] },
    });

    it('is downloaded again at the first change that names a status, and keeps the queue', async () => {
      const { db, store, engine } = await openTab(server, pulls);
      pulls.answer(firstSync);
      await engine.pull();
      await engine.mutate('issue.set_title', { issue_id: ISSUE, title: 'Mine' });

      pulls.answer(pull('2', [upsert('issue', { ...rows.issue(SEC_ISSUE, SEC, 1), status_id: status.id })]), complete);
      expect(await engine.pull()).toMatchObject({ status: 'pulled', cursor: '3' });

      expect(pulls.requests.map(({ cursor }) => cursor)).toEqual([null, '1', null]);
      expect(await db.team_status.count()).toBe(2);
      expect(store.row('team_status', status.id)?.name).toBe('Todo');
      expect(store.row('issue', ISSUE)?.title).toBe('Mine');
      expect(await readQueue(db)).toHaveLength(1);
    });

    it('is downloaded again when a status is made, instead of keeping only that one', async () => {
      const { db, engine } = await openTab(server, pulls);
      pulls.answer(firstSync, pull('2', [upsert('team_status', added)]), complete);
      await engine.pull();
      expect(await engine.pull()).toMatchObject({ status: 'pulled', cursor: '3' });
      expect(await db.team_status.count()).toBe(2);
    });

    it('is left alone while the old API answers', async () => {
      const { engine } = await openTab(server, pulls);
      pulls.answer(firstSync, pull('2', [upsert('issue', { ...rows.issue(ISSUE, WEB, 1), status: 'done' })]));
      await engine.pull();
      expect(await engine.pull()).toMatchObject({ status: 'pulled', cursor: '2' });
      expect(pulls.requests.map(({ cursor }) => cursor)).toEqual([null, '1']);
    });

    it('is downloaded again at most once in a tab, and never when it has statuses', async () => {
      const { engine } = await openTab(server, pulls);
      const change = (cursor: string) => pull(cursor, [upsert('team_status', { ...added, name: `Pairing ${cursor}` })]);
      pulls.answer(firstSync, change('2'), firstSync, change('3'), change('4'));
      for (let i = 0; i < 4; i++) await engine.pull();
      expect(pulls.requests.map(({ cursor }) => cursor)).toEqual([null, '1', null, '1', '3']);
    });
  });

  it('gives up after a reset answers the follow-up pull too, instead of looping', async () => {
    const { engine } = await openTab(server, pulls);
    pulls.answer({ type: 'reset', reason: 'inconsistent' }, { type: 'reset', reason: 'inconsistent' }, firstSync);
    expect(await engine.pull()).toMatchObject({ status: 'failed', resets: 2 });
    expect(pulls.requests).toHaveLength(2);
  });

  it('stops syncing at upgrade_required, tells the app once and keeps the copy and the queue', async () => {
    const asked: number[] = [];
    const { db, store, engine } = await openTab(server, pulls, { onUpgradeRequired: (v) => asked.push(v) });
    pulls.answer(firstSync);
    await engine.pull();
    await engine.mutate('issue.set_status', { issue_id: ISSUE, status: 'done' });

    pulls.answer({ type: 'upgrade_required', min_protocol_version: 2 }, firstSync);
    expect(await engine.pull()).toEqual({ status: 'upgrade_required' });
    expect(await engine.pull()).toEqual({ status: 'closed' });
    expect(await engine.push()).toMatchObject({ status: 'upgrade_required', batches: 0 });

    expect(asked).toEqual([2]);
    expect(pulls.requests).toHaveLength(2);
    expect(server.requests).toHaveLength(0);
    expect(await db.issue.count()).toBe(2);
    expect(store.row('issue', ISSUE)?.status).toBe('done');
    expect(await readQueue(db)).toHaveLength(1);
  });

  it('returns the pull in flight to a second caller and pulls once more after it', async () => {
    const { engine } = await openTab(server, pulls);
    pulls.answer(firstSync, pull('2', []));
    const first = engine.pull();
    const second = engine.pull();
    expect(second).toBe(first);
    await first;
    await until(() => pulls.requests.length === 2);
    expect(pulls.requests[1]?.cursor).toBe('1');
  });

  describe('a first sync the server has no room for, or cuts off', () => {
    const busy = (code: 'service_unavailable' | 'invalid_response', retryAfterSeconds?: number) =>
      new ApiRequestError('Try again in a moment', { code, status: 503, retryAfterSeconds });

    it('keeps the new device loading and pulls when its turn comes', async () => {
      const environment = manualEnvironment();
      const { store, engine } = await openTab(server, pulls, { environment, random: () => 0, pullInterval: 60_000 });
      const states: string[] = [];
      pulls.answer(busy('service_unavailable', 1), async () => {
        states.push(engine.getStatus().state);
        return firstSync;
      });

      engine.start();
      await until(() => pulls.requests.length === 1);
      await sleep(50);
      expect(engine.getStatus()).toMatchObject({ state: 'syncing', hasCopy: false });
      const inputs = { identified: true, storeReady: true, projectFound: false, issueCount: 0 };
      expect(projectViewState({ ...inputs, sync: engine.getStatus() })).toEqual({ kind: 'loading' });
      expect(engine.getStatus().waiting).toBe(true);

      await until(() => store.row('issue', ISSUE) !== undefined, 3000);
      expect(states).toEqual(['syncing']);
      await until(() => engine.getStatus().state === 'idle');
      expect(engine.getStatus().waiting).toBeUndefined();
    });

    it('stops saying it waits once the answer starts to arrive, before it is all here', async () => {
      let started: (() => void) | undefined;
      let finish: (answer: unknown) => void = () => {};
      pulls.answer(busy('service_unavailable', 1));
      const { engine } = await openTab(server, pulls, {
        sendPull: (request, signal, answering) => {
          if (pulls.requests.length === 0) return pulls.send(request, signal);
          started = answering;
          return new Promise((resolve) => (finish = resolve));
        },
      });

      await engine.pull();
      expect(engine.getStatus().waiting).toBe(true);
      const second = engine.pull();
      await until(() => started !== undefined);
      expect(engine.getStatus().waiting).toBe(true);
      started?.();
      expect(engine.getStatus()).toMatchObject({ state: 'syncing', hasCopy: false });
      expect(engine.getStatus().waiting).toBeUndefined();
      finish(firstSync);
      await second;
    });

    it('does not say it waits on a device that has its copy', async () => {
      const { engine } = await openTab(server, pulls);
      pulls.answer(firstSync, busy('service_unavailable', 1));
      await engine.pull();
      await engine.pull();
      expect(engine.getStatus()).toMatchObject({ state: 'syncing', hasCopy: true });
      expect(engine.getStatus().waiting).toBeUndefined();
    });

    const cutOff = () => new ApiRequestError('The server could not be reached', { code: 'network_error', status: 200 });

    it('keeps the new device loading while a first sync that was cut off is asked for again', async () => {
      const { engine } = await openTab(server, pulls);
      const states: string[] = [];
      pulls.answer(cutOff(), async () => {
        states.push(engine.getStatus().state);
        return firstSync;
      });

      await engine.pull();
      await sleep(20);
      expect(engine.getStatus()).toMatchObject({ state: 'syncing', hasCopy: false });
      await engine.pull();
      expect(states).toEqual(['syncing']);
      await until(() => engine.getStatus().state === 'idle');
    });

    it('says it failed when the first sync is cut off a second time', async () => {
      const { engine } = await openTab(server, pulls);
      pulls.answer(cutOff(), busy('service_unavailable', 1), cutOff());
      await engine.pull();
      await engine.pull();
      await engine.pull();
      await until(() => engine.getStatus().state === 'error');
    });

    it.each([
      ['without a Retry-After', busy('service_unavailable')],
      ['that is not from the API', busy('invalid_response', 1)],
    ])('counts a 503 %s as a failure', async (_, error) => {
      const { engine } = await openTab(server, pulls);
      pulls.answer(error);
      await engine.pull();
      await until(() => engine.getStatus().state === 'error');
    });
  });

  describe('two tabs', () => {
    it("shows the other tab's queued change after a pull, and catches up with the other tab's pulls", async () => {
      const a = await openTab(server, pulls);
      const b = await openTab(server, pulls);
      pulls.answer(firstSync);
      await a.engine.pull();

      // B's store was loaded before A's pull: B reads the whole copy again instead of applying only the delta.
      await b.engine.mutate('issue.set_title', { issue_id: ISSUE, title: 'From tab B' });
      pulls.answer(pull('2', [upsert('issue', { ...rows.issue(SEC_ISSUE, SEC, 1), status: 'done' })]));
      await b.engine.pull();
      expect(pulls.requests[1]?.cursor).toBe('1');
      expect(b.store.row('issue', ISSUE)?.title).toBe('From tab B');
      expect(b.store.row('issue', SEC_ISSUE)?.status).toBe('done');
      expect(b.store.row('activity_event_ref', id('d9'))).toBeDefined();

      // A sees B's queued change and B's pull with its next pull.
      expect(a.store.row('issue', ISSUE)?.title).toBe('Issue 1');
      pulls.answer(pull('3', []));
      await a.engine.pull();
      expect(a.store.row('issue', ISSUE)?.title).toBe('From tab B');
      expect(a.store.row('issue', SEC_ISSUE)?.status).toBe('done');
    });

    it('keeps a change of this tab whose queue write a pull of the other tab raced', async () => {
      const a = await openTab(server, pulls);
      pulls.answer(firstSync);
      await a.engine.pull();
      pulls.answer(pull('2', []));
      const pulling = a.engine.pull();
      const handle = a.engine.mutate('issue.set_status', { issue_id: ISSUE, status: 'done' });
      await pulling;
      await handle;
      expect(a.store.row('issue', ISSUE)?.status).toBe('done');
      pulls.answer(pull('3', []));
      await a.engine.pull();
      expect(a.store.row('issue', ISSUE)?.status).toBe('done');
      expect(a.store.layerIds).toHaveLength(1);
    });

    it('ignores an out-of-order answer when two tabs pull without a shared lock', async () => {
      const noLock: SyncLock = (_name, run) => run();
      const a = await openTab(server, pulls, { lock: noLock });
      const b = await openTab(server, pulls, { lock: noLock });
      pulls.answer(firstSync);
      await a.engine.pull();
      // Both tabs send from cursor 1. B's request was sent first, but its answer arrives last.
      let releaseB: () => void = () => {};
      pulls.answer(
        async () => {
          await new Promise<void>((resolve) => {
            releaseB = resolve;
          });
          return pull('2', [upsert('issue', { ...rows.issue(ISSUE, WEB, 1), title: 'Old' })]);
        },
        pull('3', [upsert('issue', { ...rows.issue(ISSUE, WEB, 1), title: 'New' })]),
      );
      const late = b.engine.pull();
      await until(() => pulls.requests.length === 2);
      expect(await a.engine.pull()).toMatchObject({ status: 'pulled', cursor: '3' });
      releaseB();
      expect(await late).toEqual({ status: 'stale' });

      expect((await a.db.issue.get(ISSUE))?.title).toBe('New');
      expect((await getSyncState(a.db)).cursor).toBe('3');
      expect(a.store.row('issue', ISSUE)?.title).toBe('New');
    });
  });

  describe('the loop', () => {
    it('pulls on start, after a push and on the timer while visible, never while hidden', async () => {
      const environment = manualEnvironment();
      const { engine } = await openTab(server, pulls, { environment, pullInterval: 30 });
      pulls.answer(firstSync, ...Array.from({ length: 50 }, (_, i) => pull(String(i + 2), [])));

      environment.hidden = true;
      engine.start();
      await sleep(100);
      expect(pulls.requests).toHaveLength(0);

      environment.hidden = false;
      environment.wake();
      // The 30 ms timer may pull again between two polls: wait for "at least", never for an exact count.
      await until(() => pulls.requests.length >= 3);

      environment.hidden = true;
      await sleep(50);
      const whileHidden = pulls.requests.length;
      await sleep(100);
      expect(pulls.requests.length).toBe(whileHidden);
    });

    it('pushes first in a round, then pulls after the push', async () => {
      const environment = manualEnvironment();
      const { engine } = await openTab(server, pulls, { environment, pullInterval: 60_000 });
      pulls.answer(firstSync, pull('2', []));
      await engine.mutate('issue.set_status', { issue_id: ISSUE, status: 'done' });
      const log: string[] = [];
      const send = server.send;
      server.send = (request, signal) => {
        log.push('push');
        return send(request, signal);
      };
      const sendPull = pulls.send;
      pulls.send = (request, signal) => {
        log.push('pull');
        return sendPull(request, signal);
      };

      engine.start();
      await until(() => log.length >= 2);
      expect(log).toEqual(['push', 'pull']);
    });

    it('stops the loop on close', async () => {
      const environment = manualEnvironment();
      const { engine } = await openTab(server, pulls, { environment, pullInterval: 10 });
      pulls.answer(firstSync, ...Array.from({ length: 50 }, (_, i) => pull(String(i + 2), [])));
      engine.start();
      await until(() => pulls.requests.length >= 1);
      engine.close();
      const atClose = pulls.requests.length;
      environment.wake();
      await sleep(50);
      expect(pulls.requests).toHaveLength(atClose);
    });

    it('does not pull once more after a pull in flight when the tab was hidden meanwhile', async () => {
      const environment = manualEnvironment();
      const { engine } = await openTab(server, pulls, { environment });
      let release: () => void = () => {};
      pulls.answer(
        async () => {
          await new Promise<void>((resolve) => {
            release = resolve;
          });
          return firstSync;
        },
        pull('2', []),
      );
      const first = engine.pull();
      await until(() => pulls.requests.length === 1);
      engine.pull(); // A timer tick or a wake-up while the first pull is in flight: one more pull after it.
      environment.hidden = true;
      release();
      expect(await first).toMatchObject({ status: 'pulled', cursor: '1' });
      await sleep(50);
      expect(pulls.requests).toHaveLength(1);

      // Shown again: the next pull runs as usual.
      environment.hidden = false;
      expect(await engine.pull()).toMatchObject({ status: 'pulled', cursor: '2' });
    });
  });
});
