// Fault injection on the web sync engine (ADR 0002, Testing; #209): dropped requests, duplicated pushes, out-of-order
// responses, a tab closed in the middle of a push and a page gone before IndexedDB has a change (#566). Each fault is injected between the engine and a small in-memory
// server that keeps the protocol's promises (`model-server.ts`); after it, the engine syncs over a good connection and
// the local copy must converge to the server: the confirmed copy in IndexedDB, the one in the store and the view the
// person sees all equal what the server holds and the person may see, the queue is empty, and every mutation ran on
// the server exactly once.
//
// The scenarios name one fault each. `chaos` mixes all of them with the person's edits, other people's edits and
// access changes from a seed: a failure prints the seed, and `SYNC_FAULT_SEED=7` runs just that one again.
// `SYNC_FAULT_RUNS` (default 40: seeds 1 to 40), `SYNC_FAULT_STEPS` (default 80) search longer, and
// `SYNC_FAULT_TRACE=1` prints every step. CI runs the defaults, so its seeds are fixed.
import type { PullRequest, PushRequest } from '@thrustq/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  deleteAllLocalDatabases,
  forgetMutations,
  getSyncState,
  journalMutation,
  type LocalDatabase,
  openLocalDatabase,
  readQueue,
  readSyncMeta,
  recordPushResults,
  recoverJournal,
  uuid7,
} from '../local-db';
import { ANA, id, memoryStorage, useFreshIndexedDb, WEB, WORKSPACE } from '../local-db/testing';
import { readConfirmedRows } from '../store/load';
import { Store } from '../store/store';
import { SyncEngine, type SyncEngineOptions } from './engine';
import { manualEnvironment } from './environment';
import { processLock } from './lock';
import { BEN, ModelServer, SEC } from './model-server';
import type { Rollback } from './rollbacks';
import { hurriedClock } from './testing';

// --- The network between the engine and the server ---

/** What happens to one request: `deliver` runs it on the server. A fault may run it never, twice, late or just once. */
type Fault = (deliver: () => unknown) => unknown;

const dropped = () => new Error('The connection dropped');

/** The request never reaches the server. */
const dropRequest: Fault = () => {
  throw dropped();
};
/** The server does its work, the answer is lost on the way back. */
const loseResponse: Fault = (deliver) => {
  deliver();
  throw dropped();
};
/** The request reaches the server twice (a retry that crossed the first, a proxy that sent it again). */
const duplicate: Fault = (deliver) => {
  const answer = deliver();
  deliver();
  return answer;
};

type Gate = { open: () => void; opened: Promise<void> };
function gate(): Gate {
  let open = () => {};
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, opened };
}

/** The server answers at once, but the answer arrives only when `gate` opens: a late response. */
const holdResponse =
  (until: Gate): Fault =>
  async (deliver) => {
    const answer = deliver();
    await until.opened;
    return answer;
  };
/** The request is on the wire and reaches the server only when `gate` opens: a late request. */
const holdRequest =
  (until: Gate): Fault =>
  async (deliver) => {
    await until.opened;
    return deliver();
  };

class Network {
  private readonly faults = { push: [] as Fault[], pull: [] as Fault[] };
  /** How many requests of each kind the engines have sent so far, delivered or not. */
  readonly sent = { push: 0, pull: 0 };

  constructor(private readonly server: ModelServer) {}

  /** The next requests of that kind suffer these faults, one each. */
  next(kind: 'push' | 'pull', ...faults: Fault[]): void {
    this.faults[kind].push(...faults);
  }

  /** A good connection again: no fault is waiting. */
  heal(): void {
    this.faults.push.length = 0;
    this.faults.pull.length = 0;
  }

  /** Waits until `count` requests of that kind have been sent: they are on their way (or held by a fault). */
  async until(kind: 'push' | 'pull', count: number): Promise<void> {
    for (let tick = 0; this.sent[kind] < count; tick++) {
      if (tick > 500) throw new Error(`Only ${this.sent[kind]} ${kind} requests were sent, expected ${count}`);
      await new Promise((resolve) => setTimeout(resolve, 1));
    }
  }

  push = (request: PushRequest, signal: AbortSignal): Promise<unknown> =>
    this.send('push', signal, () => this.server.push(request));

  pull = (request: PullRequest, signal: AbortSignal): Promise<unknown> =>
    this.send('pull', signal, () => this.server.pull(request));

  /**
   * Like a `fetch` the page cancels: closing the tab fails the call at once, but a request that already left may still
   * reach the server (the fault goes on in the background).
   */
  private send(kind: 'push' | 'pull', signal: AbortSignal, deliver: () => unknown): Promise<unknown> {
    this.sent[kind]++;
    const fault = this.faults[kind].shift();
    const work = new Promise<unknown>((resolve) => resolve(fault ? fault(deliver) : deliver()));
    work.catch(() => {});
    const cancelled = new Promise<never>((_, reject) => {
      if (signal.aborted) reject(dropped());
      signal.addEventListener('abort', () => reject(dropped()), { once: true });
    });
    return Promise.race([work, cancelled]);
  }
}

// --- Tabs ---

type Tab = { db: LocalDatabase; store: Store; engine: SyncEngine };

/** Without the Web Locks API two tabs run their rounds at the same time; `processLock` would serialise them. */
const noLock: SyncEngineOptions['lock'] = (_name, run) => run();

let tabs: Tab[] = [];
let rollbacks: Rollback[] = [];

/** A tab: its own connection to the shared local database, its own store and engine. Nothing runs unless told to. */
async function openTab(network: Network, options: Partial<SyncEngineOptions> = {}): Promise<Tab> {
  const { db } = await openLocalDatabase(ANA, WORKSPACE);
  const store = new Store();
  const engine = new SyncEngine({
    db,
    store,
    userId: ANA,
    workspaceId: WORKSPACE,
    send: network.push,
    sendPull: network.pull,
    lock: processLock,
    pushDelay: null,
    environment: manualEnvironment(),
    now: hurriedClock(),
    onRollback: (more) => rollbacks.push(...more),
    ...options,
  });
  await engine.load();
  const tab = { db, store, engine };
  tabs.push(tab);
  return tab;
}

/** The browser closes the tab: nothing is cleaned up, the connection to the database just goes, requests in flight are lost. */
function closeTab(tab: Tab): void {
  tab.engine.close();
  tab.db.close();
  tabs = tabs.filter((other) => other !== tab);
}

/** The fault "the tab closes while the request is out": `when` says whether the server saw the request before. */
const closeTabDuringRequest =
  (tab: Tab, when: 'before' | 'after'): Fault =>
  (deliver) => {
    if (when === 'after') deliver();
    closeTab(tab);
    throw dropped();
  };

/**
 * The page is about to go before IndexedDB has what it writes next: those writes never finish and nothing of them
 * lands. What was written synchronously (`localStorage`) stays, as it does over a reload or a closed tab.
 */
function loseWrites(tab: Tab): void {
  const never = (() => new Promise<never>(() => {})) as never;
  vi.spyOn(tab.db.queue, 'add').mockImplementation(never);
  vi.spyOn(tab.db.drafts, 'put').mockImplementation(never);
  vi.spyOn(tab.db, 'transaction').mockImplementation(never);
}

// --- Looking at the result ---

type Rows = Record<string, Record<string, unknown>[]>;

const byId = (rows: Iterable<Record<string, unknown>>) =>
  [...rows].sort((a, b) => ((a.id as string) < (b.id as string) ? -1 : 1));

function serverRows(server: ModelServer): Rows {
  const out: Rows = {};
  for (const [entity, table] of server.visibleRows()) if (table.size > 0) out[entity] = byId(table.values());
  return out;
}

function nonEmpty(tables: Record<string, Iterable<Record<string, unknown>>>): Rows {
  const out: Rows = {};
  for (const [entity, rows] of Object.entries(tables)) {
    const sorted = byId(rows);
    if (sorted.length > 0) out[entity] = sorted;
  }
  return out;
}

/** Pushes and pulls over a good connection until the queue is empty and the copy is at the server's cursor. */
async function settle(tab: Tab, network: Network, server: ModelServer, wait = () => {}): Promise<void> {
  network.heal();
  for (let round = 0; round < 8; round++) {
    wait();
    await tab.engine.push();
    await tab.engine.pull();
    const state = await getSyncState(tab.db);
    if ((await readQueue(tab.db)).length === 0 && state.cursor === String(server.lastSeq)) return;
  }
}

/**
 * The convergence check: the local copy compared with the server, in every place it lives. The confirmed copy on disk,
 * the confirmed copy in the store and the view (confirmed plus the queue, which is empty) equal what the server holds
 * and the person may see; the cursor is the server's last change and the held projects are the visible ones.
 */
async function expectConverged(tab: Tab, server: ModelServer, why: string): Promise<void> {
  const wanted = serverRows(server);
  const onDisk = nonEmpty((await readConfirmedRows(tab.db)) as Record<string, Iterable<Record<string, unknown>>>);
  expect(onDisk, `${why}: the confirmed copy on disk and the server`).toEqual(wanted);
  const confirmed = nonEmpty(
    Object.fromEntries(Object.entries(tab.store.confirmed).map(([entity, table]) => [entity, table.values()])) as never,
  );
  expect(confirmed, `${why}: the confirmed copy in the store and the server`).toEqual(wanted);
  const view = nonEmpty(
    Object.fromEntries(Object.entries(tab.store.visible).map(([entity, table]) => [entity, table.values()])) as never,
  );
  expect(view, `${why}: what the person sees and the server`).toEqual(wanted);
  expect(await readQueue(tab.db), `${why}: the queue`).toEqual([]);
  const state = await getSyncState(tab.db);
  expect(state.cursor, `${why}: the cursor`).toBe(String(server.lastSeq));
  expect([...state.held.projects].sort(), `${why}: the held projects`).toEqual(
    [...(wanted.project ?? [])].map((row) => row.id as string),
  );
}

/** No mutation ran twice on the server, whatever was lost or repeated on the way. */
function expectRunAtMostOnce(server: ModelServer, why: string): void {
  for (const [mutationId, runs] of server.runs) expect(runs, `${why}: runs of ${mutationId}`).toBe(1);
}

const ISSUE = id('d1');
const OTHER = id('d2');
const SECRET = id('d3');

/** Two issues in WEB and one in SEC, made by BEN before ANA ever syncs. */
function seedServer(): ModelServer {
  const server = new ModelServer();
  server.edit('issue.create', { id: ISSUE, project_id: WEB, title: 'First' });
  server.edit('issue.create', { id: OTHER, project_id: WEB, title: 'Second' });
  server.edit('issue.create', { id: SECRET, project_id: SEC, title: 'Hidden' });
  return server;
}

describe('fault injection on the web sync engine', () => {
  let server: ModelServer;
  let network: Network;

  beforeEach(() => {
    useFreshIndexedDb();
    vi.stubGlobal('localStorage', memoryStorage());
    server = seedServer();
    network = new Network(server);
    rollbacks = [];
  });
  afterEach(() => {
    for (const tab of tabs) {
      tab.engine.close();
      tab.db.close();
    }
    tabs = [];
  });

  /** A tab that has synced once, with an issue in the copy to edit. */
  async function syncedTab(options: Partial<SyncEngineOptions> = {}): Promise<Tab> {
    const tab = await openTab(network, options);
    expect(await tab.engine.pull()).toMatchObject({ status: 'pulled' });
    await expectConverged(tab, server, 'after the first sync');
    return tab;
  }

  describe('dropped requests', () => {
    it('keeps a push whose request never arrived and sends it again, once', async () => {
      const tab = await syncedTab();
      const { mutationId } = await tab.engine.mutate('issue.set_status', { issue_id: ISSUE, status: 'done' });
      network.next('push', dropRequest, dropRequest);

      expect(await tab.engine.push()).toMatchObject({ status: 'failed' });
      expect(await tab.engine.push()).toMatchObject({ status: 'failed' });
      expect(server.runs.size, 'nothing ran on the server yet').toBe(0);
      expect(tab.store.row('issue', ISSUE)?.status, 'the person still sees their change').toBe('done');
      expect(await readQueue(tab.db)).toMatchObject([{ mutation_id: mutationId, state: 'pending' }]);

      await settle(tab, network, server);
      expectRunAtMostOnce(server, 'dropped requests');
      expect(server.runs.get(mutationId)).toBe(1);
      await expectConverged(tab, server, 'after the dropped requests');
    });

    it('answers the lost response of a push from the stored result, and gives the new issue its number', async () => {
      const tab = await syncedTab();
      const issueId = uuid7();
      const { mutationId, settled } = await tab.engine.mutate('issue.create', {
        id: issueId,
        project_id: WEB,
        title: 'Created while the line was bad',
      });
      network.next('push', loseResponse);

      expect(await tab.engine.push()).toMatchObject({ status: 'failed' });
      expect(server.runs.get(mutationId), 'the server did it').toBe(1);
      expect(await readQueue(tab.db), 'the client does not know').toMatchObject([{ state: 'pending' }]);

      await settle(tab, network, server);
      expect(await settled).toMatchObject({ status: 'applied', result: { number: 3 } });
      expect(server.runs.get(mutationId), 'sent again, not run again').toBe(1);
      expect(server.pushRequests).toHaveLength(2);
      expect(tab.store.row('issue', issueId)?.number).toBe(3);
      await expectConverged(tab, server, 'after the lost response');
    });

    it('catches up after dropped pulls: lost requests and lost responses change nothing', async () => {
      const tab = await syncedTab();
      server.edit('issue.set_title', { issue_id: ISSUE, title: 'Renamed by Ben' });
      server.edit('comment.create', { id: id('e1'), issue_id: ISSUE, body: 'Hello' });
      const before = (await getSyncState(tab.db)).cursor;
      network.next('pull', dropRequest, loseResponse, dropRequest);

      for (let tries = 0; tries < 3; tries++) {
        expect(await tab.engine.pull()).toMatchObject({ status: 'failed' });
        expect(tab.store.row('issue', ISSUE)?.title, 'nothing half applied').toBe('First');
        expect((await getSyncState(tab.db)).cursor).toBe(before);
      }
      expect(await tab.engine.pull()).toMatchObject({ status: 'pulled' });
      await expectConverged(tab, server, 'after the dropped pulls');
    });

    it('survives a whole batch of edits with every other request dropped', async () => {
      const tab = await syncedTab();
      for (let n = 0; n < 6; n++) await tab.engine.mutate('issue.set_title', { issue_id: ISSUE, title: `Title ${n}` });
      await tab.engine.mutate('comment.create', { id: id('e2'), issue_id: OTHER, body: 'A comment' });
      network.next('push', dropRequest, loseResponse, dropRequest, loseResponse);
      network.next('pull', dropRequest, loseResponse);
      for (let n = 0; n < 4; n++) {
        await tab.engine.push();
        await tab.engine.pull();
      }
      await settle(tab, network, server);
      expectRunAtMostOnce(server, 'dropped requests');
      expect(server.runs.size).toBe(7);
      await expectConverged(tab, server, 'after the dropped batch');
    });
  });

  describe('duplicated pushes', () => {
    it('runs a push that reaches the server twice once', async () => {
      const tab = await syncedTab();
      const issueId = uuid7();
      await tab.engine.mutate('issue.create', { id: issueId, project_id: WEB, title: 'Twice on the wire' });
      await tab.engine.mutate('issue.set_priority', { issue_id: ISSUE, priority: 'urgent' });
      network.next('push', duplicate);

      expect(await tab.engine.push()).toMatchObject({ status: 'pushed' });
      expect(server.pushRequests, 'the server got it twice').toHaveLength(2);
      expect(server.pushRequests[0]).toEqual(server.pushRequests[1]);
      await settle(tab, network, server);
      expectRunAtMostOnce(server, 'a duplicated push');
      expect(server.runs.size).toBe(2);
      await expectConverged(tab, server, 'after the duplicated push');
    });

    it('lets two tabs without a lock send the same queue, and applies it once', async () => {
      const first = await syncedTab({ lock: noLock });
      await first.engine.mutate('issue.create', { id: uuid7(), project_id: WEB, title: 'New' });
      await first.engine.mutate('issue.set_title', { issue_id: OTHER, title: 'Edited in two tabs' });
      const second = await openTab(network, { lock: noLock });

      // The first tab's request is held on the way, so the second tab reads the same pending queue and sends it too.
      const held = gate();
      network.next('push', holdRequest(held));
      const slow = first.engine.push();
      await network.until('push', 1);
      expect(await second.engine.push()).toMatchObject({ status: 'pushed' });
      held.open();
      expect(await slow).toMatchObject({ status: 'pushed' });
      expect(server.pushRequests, 'both tabs sent it').toHaveLength(2);
      expect(server.pushRequests[0]).toEqual(server.pushRequests[1]);
      await settle(first, network, server);
      await settle(second, network, server);
      expectRunAtMostOnce(server, 'two tabs');
      expect(server.runs.size).toBe(2);
      await expectConverged(first, server, 'the first tab');
      await expectConverged(second, server, 'the second tab');
    });

    it('records a duplicated answer once: the entry keeps its first result and mark', async () => {
      const tab = await syncedTab();
      const { mutationId } = await tab.engine.mutate('issue.set_status', { issue_id: ISSUE, status: 'done' });
      const answer = { mutation_id: mutationId, status: 'applied', result: {} } as const;
      const first = await recordPushResults(tab.db, [answer]);
      const marked = await readQueue(tab.db);
      const second = await recordPushResults(tab.db, [answer, answer]);
      expect(first.applied).toHaveLength(1);
      expect(second.applied, 'the same answer again changes nothing').toHaveLength(0);
      expect(second.ignored).toEqual([mutationId, mutationId]);
      expect(await readQueue(tab.db)).toEqual(marked);
    });

    it('answers the retry of a rejected mutation with the same rejection', async () => {
      const tab = await syncedTab();
      const { mutationId, settled } = await tab.engine.mutate('issue.set_status', { issue_id: ISSUE, status: 'done' });
      // Gone for everyone before the push: the server says not found, and says it again to the retry.
      server.setVisible(WEB, false);
      network.next('push', loseResponse);
      await tab.engine.push();
      await settle(tab, network, server);
      expect(await settled).toMatchObject({ status: 'rejected', code: 'not_found' });
      expect(server.runs.get(mutationId)).toBe(1);
      expect(rollbacks).toHaveLength(1);
      await expectConverged(tab, server, 'after the rejection');
    });
  });

  describe('out-of-order responses', () => {
    it('ignores the late answer of an old pull instead of going back in time', async () => {
      const slow = await syncedTab({ lock: noLock });
      const quick = await openTab(network, { lock: noLock });
      server.edit('issue.set_title', { issue_id: ISSUE, title: 'Old news' });

      // The slow tab's pull is answered at once but arrives late; meanwhile the server moves on and the other tab
      // pulls the newer state.
      const late = gate();
      network.next('pull', holdResponse(late));
      const slowPull = slow.engine.pull();
      await network.until('pull', 1);
      server.edit('issue.set_title', { issue_id: ISSUE, title: 'Fresh' });
      server.edit('comment.create', { id: id('e3'), issue_id: ISSUE, body: 'Newer' });
      expect(await quick.engine.pull()).toMatchObject({ status: 'pulled' });
      late.open();

      expect(await slowPull).toMatchObject({ status: 'stale' });
      expect((await getSyncState(slow.db)).cursor, 'the copy did not go back').toBe(String(server.lastSeq));
      await settle(slow, network, server);
      await expectConverged(slow, server, 'the tab that got the late answer');
      await expectConverged(quick, server, 'the tab that pulled first');
    });

    it('applies a push whose request arrives after the same mutations were pushed from another tab', async () => {
      const dying = await syncedTab();
      const { mutationId } = await dying.engine.mutate('issue.set_status', { issue_id: ISSUE, status: 'in_review' });
      await dying.engine.mutate('comment.create', {
        id: id('e4'),
        issue_id: ISSUE,
        body: 'Sent from a tab that closed',
      });
      const stuck = gate();
      network.next('push', holdRequest(stuck));
      const lost = dying.engine.push();
      await network.until('push', 1);
      closeTab(dying);
      expect(await lost).toMatchObject({ status: 'closed' });

      // The person opens the app again: the queue is on disk, so the mutations go out again, on a new connection.
      const reopened = await openTab(network);
      await settle(reopened, network, server);
      expect(server.runs.get(mutationId)).toBe(1);

      // And now the request of the closed tab, held up on the way, reaches the server after all.
      const before = server.lastSeq;
      stuck.open();
      await vi.waitFor(() => expect(server.pushRequests).toHaveLength(2));
      expect(server.lastSeq, 'the late request wrote nothing').toBe(before);
      expectRunAtMostOnce(server, 'a late request');
      await expectConverged(reopened, server, 'after the late request');
    });

    it('takes a push answered late after the other tab already sent and stored the same entries', async () => {
      const a = await syncedTab({ lock: noLock });
      const { mutationId } = await a.engine.mutate('issue.set_title', { issue_id: ISSUE, title: 'From tab A' });
      const b = await openTab(network, { lock: noLock });
      await b.engine.mutate('issue.set_priority', { issue_id: ISSUE, priority: 'high' });

      // A's answer is slow. B sends the whole pending queue (A's entry too, which A has not stored yet).
      const late = gate();
      network.next('push', holdResponse(late));
      const first = a.engine.push();
      await network.until('push', 1);
      expect(await b.engine.push()).toMatchObject({ status: 'pushed' });
      late.open();
      expect(await first).toMatchObject({ status: 'pushed' });

      await settle(a, network, server);
      await settle(b, network, server);
      expect(server.runs.get(mutationId)).toBe(1);
      expectRunAtMostOnce(server, 'two pushes');
      await expectConverged(a, server, 'tab A');
      await expectConverged(b, server, 'tab B');
    });
  });

  describe('a tab closed in the middle of a push', () => {
    it.each(['before', 'after'] as const)(
      'sends it again from the reopened app: the server saw it %s the close',
      async (when) => {
        const tab = await syncedTab();
        const issueId = uuid7();
        const { mutationId } = await tab.engine.mutate('issue.create', {
          id: issueId,
          project_id: WEB,
          title: 'Closed in flight',
        });
        await tab.engine.mutate('comment.create', { id: id('e5'), issue_id: issueId, body: 'On the new issue' });
        network.next('push', closeTabDuringRequest(tab, when));
        expect(await tab.engine.push()).toMatchObject({ status: 'closed' });
        expect(server.runs.get(mutationId)).toBe(when === 'after' ? 1 : undefined);

        const reopened = await openTab(network);
        expect(reopened.store.row('issue', issueId)?.number, 'shown as WEB-? after the reload').toBe(0);
        expect(await readQueue(reopened.db)).toHaveLength(2);
        await settle(reopened, network, server);
        expect(server.runs.get(mutationId), 'once, whichever way').toBe(1);
        expect(reopened.store.row('issue', issueId)?.number).toBe(3);
        expectRunAtMostOnce(server, 'a closed tab');
        await expectConverged(reopened, server, 'after reopening');
      },
    );

    it('leaves the copy and the cursor together when the tab closes during a pull', async () => {
      const tab = await syncedTab();
      server.edit('issue.set_title', { issue_id: ISSUE, title: 'While you were away' });
      server.edit('issue.set_status', { issue_id: OTHER, status: 'done' });
      const before = (await getSyncState(tab.db)).cursor;
      network.next('pull', closeTabDuringRequest(tab, 'after'));
      expect(await tab.engine.pull()).toMatchObject({ status: 'closed' });

      const reopened = await openTab(network);
      expect(reopened.store.row('issue', ISSUE)?.title, 'the old copy, whole').toBe('First');
      expect((await getSyncState(reopened.db)).cursor, 'the old cursor with the old copy').toBe(before);
      await settle(reopened, network, server);
      await expectConverged(reopened, server, 'after the pull that was cut off');
    });
  });

  describe('a page gone before IndexedDB has the write (#566)', () => {
    it('keeps a change the person saw, and sends it once', async () => {
      const tab = await syncedTab();
      loseWrites(tab);
      void tab.engine.mutate('issue.set_status', { issue_id: ISSUE, status: 'done' });
      expect(tab.store.row('issue', ISSUE)?.status, 'on screen').toBe('done');
      closeTab(tab);

      const reopened = await openTab(network);
      expect(reopened.store.row('issue', ISSUE)?.status, 'still there after the reload').toBe('done');
      expect(await readQueue(reopened.db)).toMatchObject([{ name: 'issue.set_status', state: 'pending' }]);
      await settle(reopened, network, server);
      expect(server.runs.size).toBe(1);
      expectRunAtMostOnce(server, 'a lost write');
      await expectConverged(reopened, server, 'after the lost write');
    });

    it('keeps several changes and a bulk edit in the order they were made', async () => {
      const tab = await syncedTab();
      const issueId = uuid7();
      loseWrites(tab);
      void tab.engine.mutate('issue.create', { id: issueId, project_id: WEB, title: 'Made as the tab closed' });
      void tab.engine.mutate('comment.create', { id: id('e6'), issue_id: issueId, body: 'And a comment' });
      void tab.engine.mutateMany([
        { name: 'issue.set_priority', args: { issue_id: ISSUE, priority: 'high' } },
        { name: 'issue.set_priority', args: { issue_id: OTHER, priority: 'high' } },
      ]);
      void tab.engine.mutate('issue.set_priority', { issue_id: ISSUE, priority: 'low' });
      closeTab(tab);

      const reopened = await openTab(network);
      expect((await readQueue(reopened.db)).map((entry) => entry.name)).toEqual([
        'issue.create',
        'comment.create',
        'issue.set_priority',
        'issue.set_priority',
        'issue.set_priority',
      ]);
      await settle(reopened, network, server);
      expect(server.runs.size).toBe(5);
      expect(reopened.store.row('issue', ISSUE)?.priority).toBe('low');
      expect(rollbacks).toEqual([]);
      await expectConverged(reopened, server, 'after the lost writes');
    });

    it('lets a tab that is already open send it, before what is done there next', async () => {
      const closing = await syncedTab();
      const other = await openTab(network);
      loseWrites(closing);
      void closing.engine.mutate('issue.set_title', { issue_id: ISSUE, title: 'From the closed tab' });
      closeTab(closing);

      // The person is back in the other tab: the focus runs a round.
      await other.engine.push();
      await other.engine.mutate('issue.set_title', { issue_id: ISSUE, title: 'Typed afterwards' });
      await settle(other, network, server);
      expect(server.runs.size).toBe(2);
      expect(other.store.row('issue', ISSUE)?.title).toBe('Typed afterwards');
      await expectConverged(other, server, 'the tab that stayed');
    });

    it('does not queue twice what IndexedDB did get before the page went', async () => {
      const tab = await syncedTab();
      // The page goes between the commit and the cleanup that follows it.
      vi.spyOn(localStorage, 'removeItem').mockImplementationOnce(() => {});
      const { mutationId } = await tab.engine.mutate('issue.set_status', { issue_id: ISSUE, status: 'done' });
      closeTab(tab);

      const reopened = await openTab(network);
      expect(await readQueue(reopened.db)).toMatchObject([{ mutation_id: mutationId }]);
      await settle(reopened, network, server);
      expect(server.runs.get(mutationId)).toBe(1);
      expect(localStorage.length, 'nothing left behind').toBe(0);
    });

    it('brings nothing back that the person was told was not saved', async () => {
      const tab = await syncedTab();
      vi.spyOn(tab.db.queue, 'add').mockImplementation((() => Promise.reject(new Error('Quota exceeded'))) as never);
      await expect(tab.engine.mutate('issue.set_status', { issue_id: ISSUE, status: 'done' })).rejects.toThrow('Quota');
      closeTab(tab);

      const reopened = await openTab(network);
      expect(await readQueue(reopened.db)).toEqual([]);
      expect(reopened.store.row('issue', ISSUE)?.status).not.toBe('done');
    });

    it('writes nothing outside the database once another tab has deleted it', async () => {
      const tab = await syncedTab();
      await deleteAllLocalDatabases();
      // The sign-in page replaces this one and its description field hands over its text on the way out.
      loseWrites(tab);
      void tab.engine.mutate('issue.set_title', { issue_id: ISSUE, title: 'Typed before signing out elsewhere' });
      expect(localStorage.length).toBe(0);
    });

    /** A description save the server refused: the person's text is a draft. */
    async function draftedTab(): Promise<Tab> {
      const tab = await syncedTab();
      await tab.engine.mutate('issue.set_description', { issue_id: ISSUE, description: 'Mine', base_version: 0 });
      server.edit('issue.set_description', { issue_id: ISSUE, description: 'Ben was first', base_version: 0 });
      await settle(tab, network, server);
      expect(tab.engine.getDraft(ISSUE)?.text).toBe('Mine');
      return tab;
    }

    it('keeps what was typed into a description draft', async () => {
      const tab = await draftedTab();
      loseWrites(tab);
      void tab.engine.editDraft(ISSUE, 'Mine, and more');
      closeTab(tab);

      const reopened = await openTab(network);
      expect(reopened.engine.getDraft(ISSUE)?.text).toBe('Mine, and more');
    });

    it('keeps a draft sent with "use mine" as a queued save', async () => {
      const tab = await draftedTab();
      loseWrites(tab);
      void tab.engine.sendDraft(ISSUE, 1);
      closeTab(tab);

      const reopened = await openTab(network);
      expect(reopened.engine.getDraft(ISSUE)).toBeUndefined();
      await settle(reopened, network, server);
      expect(reopened.store.row('issue', ISSUE)?.description).toBe('Mine');
      await expectConverged(reopened, server, 'after using mine');
    });
  });

  describe('what a page left, in a tab that stayed open (#566 review)', () => {
    async function draftedTab(issueId: string = ISSUE): Promise<Tab> {
      const tab = await syncedTab();
      await tab.engine.mutate('issue.set_description', { issue_id: issueId, description: 'Mine', base_version: 0 });
      server.edit('issue.set_description', { issue_id: issueId, description: 'Ben was first', base_version: 0 });
      await settle(tab, network, server);
      expect(tab.engine.getDraft(issueId)?.text).toBe('Mine');
      return tab;
    }

    /** The draft write of this tab alone never gets through; the rest of the database works. */
    const loseDraftWrite = (tab: Tab) =>
      vi.spyOn(tab.db.drafts, 'put').mockImplementationOnce((() => new Promise<never>(() => {})) as never);

    /** A closed tab typed more into the draft the other tab still shows. */
    async function typedInAClosedTab(): Promise<Tab> {
      const closing = await draftedTab();
      const other = await openTab(network);
      // A later millisecond than the draft the other tab read.
      await new Promise((resolve) => setTimeout(resolve, 5));
      loseWrites(closing);
      void closing.engine.editDraft(ISSUE, 'Mine, and more');
      closeTab(closing);
      return other;
    }

    it('shows the newer draft text there, and "use mine" sends that', async () => {
      const other = await typedInAClosedTab();
      await other.engine.push();
      expect(other.engine.getDraft(ISSUE)?.text).toBe('Mine, and more');
      await other.engine.sendDraft(ISSUE, 1);
      await settle(other, network, server);
      expect(other.store.row('issue', ISSUE)?.description).toBe('Mine, and more');
    });

    it('does not send an older text than it has when "use mine" comes first: it shows the newer one', async () => {
      const other = await typedInAClosedTab();
      expect(await other.engine.sendDraft(ISSUE, 1)).toBeNull();
      expect(await readQueue(other.db), 'nothing the person has not seen').toEqual([]);
      expect(other.engine.getDraft(ISSUE)?.text).toBe('Mine, and more');
      await other.engine.sendDraft(ISSUE, 1);
      await settle(other, network, server);
      expect(other.store.row('issue', ISSUE)?.description).toBe('Mine, and more');
    });

    it('never deletes unsent a newer text another tab has stored', async () => {
      const typing = await draftedTab();
      const other = await openTab(network);
      await new Promise((resolve) => setTimeout(resolve, 5));
      await typing.engine.editDraft(ISSUE, 'Mine, and more');

      // This page never saw the newer text and asks to use what it shows.
      await other.engine.sendDraft(ISSUE, 1);
      await settle(other, network, server);
      expect(await other.db.drafts.get(ISSUE)).toMatchObject({ text: 'Mine, and more' });
      expect(other.engine.getDraft(ISSUE)?.text).toBe('Mine, and more');
    });

    it('nor when the closed tab\'s "use mine" is recovered after a newer text was stored', async () => {
      const closing = await draftedTab();
      const typing = await openTab(network);
      loseWrites(closing);
      void closing.engine.sendDraft(ISSUE, 1);
      closeTab(closing);
      await new Promise((resolve) => setTimeout(resolve, 5));
      await typing.engine.editDraft(ISSUE, 'Mine, and more');

      await typing.engine.push();
      expect(await typing.db.drafts.get(ISSUE)).toMatchObject({ text: 'Mine, and more' });
      expect(typing.engine.getDraft(ISSUE)?.text).toBe('Mine, and more');
    });

    it('drops the draft there once the closed tab used it', async () => {
      const closing = await draftedTab();
      const other = await openTab(network);
      loseWrites(closing);
      void closing.engine.sendDraft(ISSUE, 1);
      closeTab(closing);

      await other.engine.push();
      expect(other.engine.getDraft(ISSUE)).toBeUndefined();
      await settle(other, network, server);
      expect(other.store.row('issue', ISSUE)?.description).toBe('Mine');
    });

    it('does not send what a tab reported as not saved, though another tab had already queued it', async () => {
      const failing = await syncedTab();
      const other = await openTab(network);
      let fail = () => {};
      vi.spyOn(failing.db.queue, 'add').mockImplementationOnce(
        (() =>
          new Promise((_, reject) => {
            fail = () => reject(new Error('Quota exceeded'));
          })) as never,
      );
      const write = expect(
        failing.engine.mutate('issue.set_status', { issue_id: ISSUE, status: 'done' }),
      ).rejects.toThrow('Quota');
      await recoverJournal(other.db);
      fail();
      await write;

      await vi.waitFor(async () => expect(await readQueue(other.db)).toEqual([]));
      await settle(other, network, server);
      expect(server.runs.size).toBe(0);
    });

    it('keeps the draft when a "use mine" another tab had queued is reported as not saved', async () => {
      const failing = await draftedTab();
      const other = await openTab(network);
      let fail = () => {};
      vi.spyOn(failing.db, 'transaction').mockImplementationOnce(
        (() =>
          new Promise((_, reject) => {
            fail = () => reject(new Error('Quota exceeded'));
          })) as never,
      );
      const write = expect(failing.engine.sendDraft(ISSUE, 1)).rejects.toThrow('Quota');
      await recoverJournal(other.db);
      fail();
      await write;

      await vi.waitFor(async () => expect(await readQueue(other.db)).toEqual([]));
      expect(await other.db.drafts.get(ISSUE)).toMatchObject({ text: 'Mine' });
    });

    it('does not queue what was given up while it was being recovered', async () => {
      const tab = await syncedTab();
      const mutationId = uuid7();
      journalMutation(tab.db.name, { mutation_id: mutationId, name: 'issue.set_title', args: {} });
      const recovery = recoverJournal(tab.db);
      forgetMutations(tab.db.name, [mutationId]);
      await recovery;
      expect(await readQueue(tab.db)).toEqual([]);
    });

    it('writes no draft text beside the database once its engine is closed', async () => {
      const tab = await draftedTab();
      tab.engine.close();
      tab.db.close();
      await tab.engine.editDraft(ISSUE, 'Handed over as the page was torn down').catch(() => {});
      expect(localStorage.length).toBe(0);
    });

    it('leaves a write of its own that is still in flight alone', async () => {
      const tab = await syncedTab();
      vi.spyOn(tab.db.queue, 'add').mockImplementationOnce((() => new Promise<never>(() => {})) as never);
      void tab.engine.mutate('issue.set_status', { issue_id: ISSUE, status: 'done' });
      expect(await tab.engine.push()).toMatchObject({ status: 'idle' });
      expect(server.runs.size).toBe(0);
      expect(localStorage.length, 'the copy stays until the write is through').toBe(1);
    });

    it('removes the copy of a draft the person discards', async () => {
      const tab = await draftedTab();
      loseDraftWrite(tab);
      void tab.engine.editDraft(ISSUE, 'Never mind');
      await tab.engine.discardDraft(ISSUE);
      expect(localStorage.length).toBe(0);
    });

    it('removes the copy of a draft with the access to its issue', async () => {
      const tab = await draftedTab(SECRET);
      loseDraftWrite(tab);
      void tab.engine.editDraft(SECRET, 'About the hidden issue');
      server.setVisible(SEC, false);
      await tab.engine.pull();
      expect(tab.engine.getDraft(SECRET)).toBeUndefined();
      expect(localStorage.length).toBe(0);
    });

    it('does not bring back a draft that is gone', async () => {
      const closing = await draftedTab();
      loseDraftWrite(closing);
      void closing.engine.editDraft(ISSUE, 'Typed, then used in another tab');
      await closing.db.drafts.delete(ISSUE);
      closeTab(closing);

      const reopened = await openTab(network);
      expect(reopened.engine.getDraft(ISSUE)).toBeUndefined();
      expect(await reopened.db.drafts.count()).toBe(0);
      expect(localStorage.length).toBe(0);
    });
  });

  describe('faults with other people and access changes', () => {
    it('purges a project lost while the push was in flight and drops what was queued for it', async () => {
      const tab = await syncedTab();
      expect(tab.store.row('issue', SECRET)?.title).toBe('Hidden');
      const { settled } = await tab.engine.mutate('issue.set_status', { issue_id: SECRET, status: 'done' });
      await tab.engine.mutate('issue.set_status', { issue_id: ISSUE, status: 'done' });
      server.setVisible(SEC, false);
      network.next('push', loseResponse);
      network.next('pull', dropRequest);
      await tab.engine.push();
      await tab.engine.pull();
      await settle(tab, network, server);

      expect(await settled).toMatchObject({ status: 'rejected', code: 'not_found' });
      expect(tab.store.row('issue', SECRET), 'nothing of the lost project stays').toBeUndefined();
      expect(tab.store.row('issue', ISSUE)?.status).toBe('done');
      expectRunAtMostOnce(server, 'access lost');
      await expectConverged(tab, server, 'after losing the project');
    });

    it('takes a project back in full when access returns, after a dropped pull', async () => {
      const tab = await syncedTab();
      server.setVisible(SEC, false);
      await tab.engine.pull();
      expect(tab.store.row('issue', SECRET)).toBeUndefined();
      server.edit('issue.set_title', { issue_id: SECRET, title: 'Changed while hidden' }, BEN);
      server.setVisible(SEC, true);
      network.next('pull', loseResponse);
      await tab.engine.pull();
      await settle(tab, network, server);
      expect(tab.store.row('issue', SECRET)?.title).toBe('Changed while hidden');
      await expectConverged(tab, server, 'after getting the project back');
    });

    it("keeps the person's text as a draft when a lost response hides a description conflict", async () => {
      const tab = await syncedTab();
      const { settled } = await tab.engine.mutate('issue.set_description', {
        issue_id: ISSUE,
        description: 'My version',
        base_version: 0,
      });
      server.edit('issue.set_description', { issue_id: ISSUE, description: 'Ben was first', base_version: 0 });
      network.next('push', loseResponse);
      await tab.engine.push();
      await settle(tab, network, server);
      expect(await settled).toMatchObject({ status: 'rejected', code: 'description_conflict' });
      expect(tab.engine.getDraft(ISSUE)?.text, 'the text is not lost').toBe('My version');
      expect(tab.store.row('issue', ISSUE)?.description).toBe('Ben was first');
      await expectConverged(tab, server, 'after the conflict');
    });
  });
});

// --- Chaos: every fault, the person's edits, other people's edits and access changes, from a seed ---

const SEEDS = process.env.SYNC_FAULT_SEED
  ? process.env.SYNC_FAULT_SEED.split(',').map((seed) => Number(seed.trim()))
  : Array.from({ length: Number(process.env.SYNC_FAULT_RUNS ?? 40) }, (_, index) => index + 1);
const STEPS = Number(process.env.SYNC_FAULT_STEPS ?? 80);

/** mulberry32: the same seed gives the same numbers everywhere. */
function random(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (max: number) => Math.floor(next() * max);
  const hex = (length: number) => Array.from({ length }, () => int(16).toString(16)).join('');
  return {
    chance: (p: number) => next() < p,
    int,
    pick: <T>(items: readonly T[]): T | undefined => items[int(items.length)],
    weighted<T>(entries: readonly (readonly [number, T])[]): T {
      let left = next() * entries.reduce((sum, [weight]) => sum + weight, 0);
      for (const [weight, value] of entries) {
        left -= weight;
        if (left < 0) return value;
      }
      return (entries.at(-1) as readonly [number, T])[1];
    },
    /** A UUID v7 shape with a timestamp of 2026, as the app's own IDs have. */
    uuid7: () => `019b${hex(4)}-${hex(4)}-7${hex(3)}-8${hex(3)}-${hex(12)}`,
  };
}

describe('chaos', () => {
  beforeEach(() => {
    useFreshIndexedDb();
    vi.stubGlobal('localStorage', memoryStorage());
    rollbacks = [];
  });
  afterEach(() => {
    for (const tab of tabs) {
      tab.engine.close();
      tab.db.close();
    }
    tabs = [];
    vi.unstubAllGlobals();
  });

  it.each(SEEDS)('converges for seed %i', { timeout: 60_000 }, async (seed) => {
    const rng = random(seed);
    const trace: string[] = [];
    const server = seedServer();
    const network = new Network(server);
    const made: { id: string; name: string; step: number; issueId?: string; projectId?: string }[] = [];
    const open: Tab[] = [];
    const note = (line: string) => trace.push(`${String(trace.length + 1).padStart(3)}  ${line}`);

    let newest = '';
    const newMutationId = () => {
      newest = rng.uuid7();
      return newest;
    };
    // The clock of the retry times: some seconds pass with every step, so a push right after a failed one waits.
    let time = Date.now();
    const now = () => time;
    const later = () => {
      time += 120_000;
    };
    const open1 = async () => {
      const tab = await openTab(network, { lock: noLock, newMutationId, now });
      open.push(tab);
      return tab;
    };
    const close1 = (tab: Tab) => {
      closeTab(tab);
      open.splice(open.indexOf(tab), 1);
    };

    /** A fault for the next request, or none. A tab that closes comes back at once, as when the person reopens the app. */
    const fault = (tab: Tab, kind: 'push' | 'pull'): Fault | undefined =>
      rng.weighted<Fault | undefined>([
        [50, undefined],
        [
          kind === 'push' ? 6 : 0,
          (deliver) => {
            // The server fails on its own side: an `error` result for the first mutation, nothing stored.
            server.failNext++;
            return deliver();
          },
        ],
        [14, dropRequest],
        [14, loseResponse],
        [8, duplicate],
        [kind === 'pull' ? 3 : 0, () => ({ type: 'reset', reason: 'cursor_ahead' })],
        [7, (deliver) => closeTabDuringRequest(tab, 'before')(deliver)],
        [7, (deliver) => closeTabDuringRequest(tab, 'after')(deliver)],
      ]);

    const issues = (tab: Tab) => [...tab.store.visible.issue.values()];
    /** `gone`: the page goes before the queue write, so the change is only what was on screen. */
    const mutate = async (tab: Tab, gone = false) => {
      if (gone) loseWrites(tab);
      const issue = rng.pick(issues(tab));
      const comments = [...tab.store.visible.comment.values()].filter((row) => row.author_id === ANA);
      const op = rng.weighted([
        [5, 'create'],
        [4, 'title'],
        [4, 'status'],
        [3, 'priority'],
        [3, 'description'],
        [3, 'comment'],
        [2, 'edit'],
        [2, 'delete'],
      ] as const);
      const done = async (
        name: string,
        handle: Promise<{ mutationId: string }>,
        of?: { id: string; project_id: string },
      ) => {
        const { mutationId } = gone ? { mutationId: newest } : await handle;
        made.push({ id: mutationId, name, step: trace.length + 1, issueId: of?.id, projectId: of?.project_id });
        note(`mutate ${name} ${mutationId.slice(0, 8)}`);
      };
      const engine = tab.engine;
      if (op === 'create') {
        const projectId = rng.chance(0.75) ? WEB : SEC;
        return done(
          'issue.create',
          engine.mutate('issue.create', { id: rng.uuid7(), project_id: projectId, title: `Issue ${rng.int(1000)}` }),
        );
      }
      if (!issue) return note('mutate: nothing to change');
      if (op === 'title')
        return done(
          'issue.set_title',
          engine.mutate('issue.set_title', { issue_id: issue.id, title: `Title ${rng.int(1000)}` }),
        );
      if (op === 'status') {
        const status = rng.pick(['backlog', 'todo', 'in_progress', 'in_review', 'done', 'canceled'] as const) ?? 'todo';
        return done('issue.set_status', engine.mutate('issue.set_status', { issue_id: issue.id, status }));
      }
      if (op === 'priority') {
        const priority = rng.pick(['urgent', 'high', 'medium', 'low', 'none'] as const) ?? 'none';
        return done('issue.set_priority', engine.mutate('issue.set_priority', { issue_id: issue.id, priority }));
      }
      if (op === 'description') {
        return done(
          'issue.set_description',
          engine.mutate('issue.set_description', {
            issue_id: issue.id,
            description: `Text ${rng.int(1000)}`,
            base_version: issue.description_version,
          }),
          issue,
        );
      }
      if (op === 'comment')
        return done(
          'comment.create',
          engine.mutate('comment.create', { id: rng.uuid7(), issue_id: issue.id, body: `Comment ${rng.int(1000)}` }),
        );
      const comment = rng.pick(comments);
      if (!comment) return note('mutate: no comment of mine');
      if (op === 'edit')
        return done(
          'comment.edit',
          engine.mutate('comment.edit', { comment_id: comment.id, body: `Edited ${rng.int(1000)}` }),
        );
      return done('comment.delete', engine.mutate('comment.delete', { comment_id: comment.id }));
    };

    /** What other people do: edits on the server that reach the copy only through a pull. */
    const remote = () => {
      const tab = open[0] as Tab;
      const issue = rng.pick(issues(tab));
      const op = rng.weighted([
        [3, 'create'],
        [3, 'title'],
        [2, 'status'],
        [2, 'description'],
        [2, 'comment'],
      ] as const);
      try {
        if (op === 'create')
          server.edit('issue.create', {
            id: rng.uuid7(),
            project_id: rng.chance(0.8) ? WEB : SEC,
            title: `Ben's ${rng.int(1000)}`,
          });
        else if (!issue) return;
        else if (op === 'title') server.edit('issue.set_title', { issue_id: issue.id, title: `Ben ${rng.int(1000)}` });
        else if (op === 'status')
          server.edit('issue.set_status', { issue_id: issue.id, status: rng.pick(['todo', 'done'] as const) });
        else if (op === 'description')
          server.edit('issue.set_description', {
            issue_id: issue.id,
            description: `Ben wrote ${rng.int(1000)}`,
            base_version: server.descriptionVersion(issue.id),
          });
        else server.edit('comment.create', { id: rng.uuid7(), issue_id: issue.id, body: `Ben says ${rng.int(1000)}` });
        note(`ben: ${op}`);
      } catch (error) {
        note(`ben: ${op} refused (${(error as Error).message})`);
      }
    };

    try {
      await open1();
      await (open[0] as Tab).engine.pull();
      for (let step = 0; step < STEPS; step++) {
        const kind = rng.weighted([
          [30, 'mutate'],
          [12, 'remote'],
          [3, 'access'],
          [16, 'push'],
          [16, 'pull'],
          [4, 'two tabs at once'],
          [3, 'late pull'],
          [3, 'open a second tab'],
          [2, 'reload'],
          [2, 'app update'],
          [4, 'a change as the tab closes'],
        ] as const);
        const tab = rng.pick(open) as Tab;
        time += rng.int(3_000);
        if (kind === 'mutate') await mutate(tab);
        else if (kind === 'a change as the tab closes') {
          await mutate(tab, true);
          close1(tab);
          note('  the tab closed before the write');
        } else if (kind === 'remote') remote();
        else if (kind === 'access') {
          const visible = !server.visibleRows().get('project')?.has(SEC);
          server.setVisible(SEC, visible);
          note(`access: SEC ${visible ? 'back' : 'gone'}`);
        } else if (kind === 'push' || kind === 'pull') {
          server.failNext = 0;
          const chosen = fault(tab, kind);
          if (chosen) network.next(kind, chosen);
          const outcome = kind === 'push' ? await tab.engine.push() : await tab.engine.pull();
          note(`${kind}: ${outcome.status}${chosen ? ' with a fault' : ''}`);
        } else if (kind === 'two tabs at once' && open.length > 1) {
          const [a, b] = open as [Tab, Tab];
          note('two tabs: push and pull at the same time');
          await Promise.all([a.engine.push(), b.engine.pull(), b.engine.push()]);
        } else if (kind === 'late pull' && open.length > 1) {
          const [a, b] = open as [Tab, Tab];
          const late = gate();
          network.next('pull', holdResponse(late));
          const slow = a.engine.pull();
          await network.until('pull', network.sent.pull + 1);
          remote();
          await b.engine.pull();
          late.open();
          note(`late pull: ${(await slow).status}`);
        } else if (kind === 'open a second tab' && open.length < 2) {
          await open1();
          note('opened a second tab');
        } else if (kind === 'app update') {
          // A new local schema: the copy goes, the queue and the drafts stay, and pushes run before the next pull.
          const meta = await readSyncMeta(tab.db);
          await tab.db.meta.put({ ...meta, schema_version: meta.schema_version - 1 });
          for (const other of [...open]) close1(other);
          await open1();
          note('app updated');
        } else if (kind === 'reload') {
          close1(tab);
          await open1();
          note('reloaded');
        }
        // A fault that was never used (nothing to send) must not hit a later request. A tab that a fault closed is
        // gone: the person reopens the app.
        network.heal();
        server.failNext = 0;
        for (const closed of open.filter((candidate) => !tabs.includes(candidate))) {
          open.splice(open.indexOf(closed), 1);
          note('  a tab closed');
        }
        if (open.length === 0) {
          await open1();
          note('  reopened');
        }
      }

      network.heal();
      server.failNext = 0;
      for (const tab of open) await settle(tab, network, server, later);
      for (const tab of open) await settle(tab, network, server, later);
      for (const [index, tab] of open.entries()) await expectConverged(tab, server, `tab ${index}`);
      if (process.env.SYNC_FAULT_TRACE)
        console.log(
          `seed ${seed}\n${trace.join('\n')}\nruns ${server.runs.size}, requests ${server.pushRequests.length} pushes ${server.pullRequests.length} pulls`,
        );
      expectRunAtMostOnce(server, 'chaos');
      const dropped = new Set(rollbacks.map((rollback) => rollback.mutationId));
      // Where a mutation ended: run on the server, dropped with a notice (its target is gone), or, for a description
      // save queued behind a refused one, folded into the draft that keeps the person's text.
      const drafts = new Set((await (open[0] as Tab).db.drafts.toArray()).map((draft) => draft.issue_id));
      // A draft goes with its issue when the access does, and what was folded into it goes too.
      const refused = new Set(
        rollbacks
          .filter((rollback) => rollback.name === 'issue.set_description')
          .map((rollback) => rollback.args.issue_id),
      );
      for (const { id: mutationId, name, step, issueId, projectId } of made) {
        const accounted =
          server.runs.get(mutationId) === 1 ||
          dropped.has(mutationId) ||
          (issueId !== undefined && (drafts.has(issueId) || (projectId === SEC && refused.has(issueId))));
        expect(accounted, `${name} ${mutationId} (step ${step}) was lost: not run, not dropped, not in a draft`).toBe(
          true,
        );
      }
    } catch (error) {
      throw new Error(
        `Fault injection failed for seed ${seed}.\nReplay it: SYNC_FAULT_SEED=${seed} SYNC_FAULT_STEPS=${STEPS} pnpm --filter @thrustq/web test lib/sync/faults.test.ts\n\n${error instanceof Error ? error.message : String(error)}\n\nThe last ${Math.min(30, trace.length)} of ${trace.length} steps:\n${trace.slice(-30).join('\n')}`,
        { cause: error },
      );
    }
  });
});
