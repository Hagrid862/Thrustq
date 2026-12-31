import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiRequestError } from '../api/error';
import { applyPullChanges, type LocalDatabase, openLocalDatabase, readQueue } from '../local-db';
import { ANA, id, pull, rows, upsert, useFreshIndexedDb, WEB, WORKSPACE } from '../local-db/testing';
import { Store } from '../store/store';
import { type PullSender, SyncEngine, type SyncEngineOptions } from './engine';
import { type ManualEnvironment, manualEnvironment } from './environment';
import { processLock } from './lock';
import type { SyncStatusState } from './status';
import { type FakeServer, fakeServer } from './testing';

const ISSUE = id('d1');

type Tab = { db: LocalDatabase; store: Store; engine: SyncEngine; states: SyncStatusState[] };
let tabs: Tab[] = [];

async function openTab(options: Partial<SyncEngineOptions> & Pick<SyncEngineOptions, 'send' | 'sendPull'>) {
  const { db } = await openLocalDatabase(ANA, WORKSPACE);
  const store = new Store();
  const engine = new SyncEngine({
    db,
    store,
    userId: ANA,
    workspaceId: WORKSPACE,
    lock: processLock,
    pushDelay: null,
    pullInterval: 1e9,
    random: () => 0,
    onRollback: () => {},
    ...options,
  });
  await engine.load();
  const states: SyncStatusState[] = [engine.getStatus().state];
  engine.subscribeStatus(() => {
    const { state } = engine.getStatus();
    if (states.at(-1) !== state) states.push(state);
  });
  const tab: Tab = { db, store, engine, states };
  tabs.push(tab);
  return tab;
}

async function seed(): Promise<void> {
  const { db } = await openLocalDatabase(ANA, WORKSPACE);
  await applyPullChanges(
    db,
    pull('1', [upsert('project', rows.project(WEB, 'WEB')), upsert('issue', rows.issue(ISSUE, WEB, 1))]),
    { resultMarkAtSend: 0 },
  );
  db.close();
}

/** Lets IndexedDB (on `setImmediate`, which no test fakes) and the promises after it run. */
async function flush(turns = 30): Promise<void> {
  for (let i = 0; i < turns; i++) await new Promise((resolve) => setImmediate(resolve));
}

async function until(check: () => boolean, turns = 2000): Promise<void> {
  for (let i = 0; i < turns && !check(); i++) await new Promise((resolve) => setImmediate(resolve));
  if (!check()) throw new Error('Timed out');
}

const networkError = () => new ApiRequestError('The connection dropped', { code: 'network_error', status: 0 });
const removed = () => new ApiRequestError('Not found', { code: 'not_found', status: 404 });
const unauthorized = () => new ApiRequestError('Sign in to continue', { code: 'unauthorized', status: 401 });

/** A pull endpoint that answers while `up`, and fails like a dropped connection otherwise. */
function pullEndpoint(environment?: ManualEnvironment) {
  let cursor = 1;
  const endpoint = {
    up: true,
    error: networkError as () => unknown,
    requests: 0,
    send: (async () => {
      endpoint.requests++;
      if (!endpoint.up || environment?.offline) throw endpoint.error();
      cursor++;
      return pull(String(cursor), []);
    }) as PullSender,
  };
  return endpoint;
}

describe('connection state, retries and sign-in', () => {
  let server: FakeServer;
  beforeEach(async () => {
    useFreshIndexedDb();
    server = fakeServer();
    await seed();
  });
  afterEach(() => {
    vi.useRealTimers();
    for (const tab of tabs) {
      tab.engine.close();
      tab.db.close();
    }
    tabs = [];
  });

  it('retries a push that fails right after the connection comes back, with the browser’s listener order', async () => {
    const environment = manualEnvironment();
    const pulls = pullEndpoint(environment);
    let failing = false;
    let sent = 0;
    const { db, engine } = await openTab({
      environment,
      pushDelay: null,
      send: async (request, signal) => {
        sent++;
        if (failing) throw networkError();
        return server.send(request, signal);
      },
      sendPull: pulls.send,
    });
    engine.start();
    await until(() => engine.getStatus().state === 'idle');
    environment.goOffline();
    await engine.mutate('issue.set_status', { issue_id: ISSUE, status: 'done' });

    failing = true;
    // `Date` too: the retry time is kept in the database and read against the clock.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    // The wake-up starts the push before the listener that counts the connection change runs.
    environment.goOnline();
    await until(() => engine.getStatus().state === 'error');
    expect(sent).toBe(1);
    failing = false;
    await vi.advanceTimersByTimeAsync(60_000);
    await until(() => sent === 2);
    await flush();
    expect((await readQueue(db)).filter((entry) => entry.state === 'pending')).toEqual([]);
  });

  it('goes offline, syncing, idle through a connection drop, and pushes what was queued once', async () => {
    const environment = manualEnvironment();
    const pulls = pullEndpoint(environment);
    const { db, engine, states } = await openTab({
      environment,
      send: async (request, signal) => {
        if (environment.offline) throw networkError();
        return server.send(request, signal);
      },
      sendPull: pulls.send,
    });
    engine.start();
    await until(() => engine.getStatus().state === 'idle');

    environment.goOffline();
    expect(engine.getStatus().state).toBe('offline');
    const handle = await engine.mutate('issue.set_status', { issue_id: ISSUE, status: 'done' });
    expect(engine.getStatus()).toMatchObject({ state: 'offline', pending: 1 });
    await engine.push();
    expect(engine.getStatus()).toMatchObject({ state: 'offline', pending: 1 });

    environment.goOnline();
    expect(engine.getStatus().state).toBe('syncing');
    await until(() => engine.getStatus().state === 'idle');

    expect(states).toEqual(['syncing', 'idle', 'offline', 'syncing', 'idle']);
    expect(server.requests.flat()).toEqual([handle.mutationId]);
    expect(server.runs.get(handle.mutationId)).toBe(1);
    expect(await readQueue(db)).toEqual([]);
  });

  it('pulls when the server says the person’s rows changed, and stops listening once closed', async () => {
    const environment = manualEnvironment();
    const pulls = pullEndpoint(environment);
    let asked = 0;
    const { engine } = await openTab({
      environment,
      send: server.send,
      sendPull: async (request, signal) => {
        asked++;
        return pulls.send(request, signal);
      },
    });
    expect(environment.watched).toEqual([]);
    engine.start();
    await until(() => engine.getStatus().state === 'idle' && asked === 1);
    expect(environment.watched).toEqual([WORKSPACE]);

    environment.serverChanged();
    await until(() => asked === 2);

    engine.close();
    expect(environment.watched).toEqual([]);
  });

  it('keeps syncing between a push that sent something and the end of the pull that follows', async () => {
    const pulls = pullEndpoint();
    const release: (() => void)[] = [];
    let hold = false;
    const { engine } = await openTab({
      send: server.send,
      sendPull: async (request, signal) => {
        if (hold) await new Promise<void>((resolve) => release.push(resolve));
        return pulls.send(request, signal);
      },
    });
    engine.start();
    await until(() => engine.getStatus().state === 'idle');

    hold = true;
    await engine.mutate('issue.set_status', { issue_id: ISSUE, status: 'done' });
    await engine.push();
    await until(() => release.length === 1);
    // The push settled and its queue entry is sent; its effect is not in the copy yet.
    expect(engine.getStatus()).toMatchObject({ state: 'syncing', pending: 0, hasCopy: true });

    release[0]?.();
    await until(() => engine.getStatus().state === 'idle');
  });

  it('keeps syncing when a pull that left before the connection came back ends: only a later pull clears it', async () => {
    const environment = manualEnvironment();
    const pulls = pullEndpoint();
    const release: (() => void)[] = [];
    let hold = false;
    const { engine } = await openTab({
      environment,
      send: server.send,
      sendPull: async (request, signal) => {
        if (hold) await new Promise<void>((resolve) => release.push(resolve));
        return pulls.send(request, signal);
      },
    });
    engine.start();
    await until(() => engine.getStatus().state === 'idle');

    hold = true;
    void engine.pull();
    await until(() => release.length === 1);
    environment.goOffline();
    environment.goOnline();
    expect(engine.getStatus().state).toBe('syncing');

    // The held pull was sent before the connection came back: its end must not clear `syncing`.
    release[0]?.();
    await until(() => release.length === 2);
    expect(engine.getStatus().state).toBe('syncing');

    // The pull the wake-up queued started after: it does.
    hold = false;
    release[1]?.();
    await until(() => engine.getStatus().state === 'idle');
  });

  it('stays syncing from a change made during a pull until the pull that started after its push has ended', async () => {
    const pulls = pullEndpoint();
    const pullGate: (() => void)[] = [];
    const pushGate: (() => void)[] = [];
    let hold = false;
    const { engine, states } = await openTab({
      send: async (request, signal) => {
        if (hold) await new Promise<void>((resolve) => pushGate.push(resolve));
        return server.send(request, signal);
      },
      sendPull: async (request, signal) => {
        if (hold) await new Promise<void>((resolve) => pullGate.push(resolve));
        return pulls.send(request, signal);
      },
    });
    engine.start();
    await until(() => engine.getStatus().state === 'idle');

    hold = true;
    // A pull is in flight when the person makes a change (a project, say, which only a pull brings).
    void engine.pull();
    await until(() => pullGate.length === 1);
    const before = states.length;
    await engine.mutate('issue.set_status', { issue_id: ISSUE, status: 'done' });
    void engine.push();

    // The pull that was already out ends first: it can't hold what the push sends after it.
    pullGate[0]?.();
    await until(() => pushGate.length === 1);
    expect(engine.getStatus().state).toBe('syncing');
    pushGate[0]?.();

    // The pull the push asks for is the next one; until it ends the copy does not have the push's effect.
    await until(() => pullGate.length === 2);
    await flush();
    expect(engine.getStatus()).toMatchObject({ state: 'syncing', pending: 0 });
    pullGate[1]?.();
    await until(() => engine.getStatus().state === 'idle');
    expect(states.slice(before)).toEqual(['syncing', 'idle']);
  });

  it('shows error while the API can’t be reached online, and idle again after a success', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
    const environment = manualEnvironment();
    const pulls = pullEndpoint();
    pulls.up = false;
    const { engine } = await openTab({ environment, send: server.send, sendPull: pulls.send });
    engine.start();
    await until(() => engine.getStatus().state === 'error');
    pulls.up = true;
    await vi.advanceTimersByTimeAsync(1000);
    await until(() => engine.getStatus().state === 'idle');
  });

  it('retries a failed pull with a growing, bounded backoff, paused while hidden or offline, reset on success', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
    const environment = manualEnvironment();
    const pulls = pullEndpoint();
    pulls.up = false;
    const { engine } = await openTab({ environment, send: server.send, sendPull: pulls.send });
    engine.start();
    await until(() => pulls.requests === 1 && engine.getStatus().state === 'error');

    // 1 s, then 2 s, then 4 s: never earlier.
    for (const [wait, expected] of [
      [999, 1],
      [1, 2],
      [1999, 2],
      [1, 3],
      [3999, 3],
      [1, 4],
    ] as const) {
      await vi.advanceTimersByTimeAsync(wait);
      await flush();
      expect(pulls.requests).toBe(expected);
    }

    // Hidden: the retry that comes due doesn't run, and nothing else is scheduled.
    environment.hidden = true;
    await vi.advanceTimersByTimeAsync(120_000);
    await flush();
    expect(pulls.requests).toBe(4);

    // Shown again: the wake-up runs a round at once; it fails and backs off from where it was (16 s).
    environment.hidden = false;
    environment.wake();
    await until(() => pulls.requests === 5);
    await vi.advanceTimersByTimeAsync(15_999);
    await flush();
    expect(pulls.requests).toBe(5);

    // Offline: no retry at all; back online, the counter starts again from 1 s.
    environment.goOffline();
    await vi.advanceTimersByTimeAsync(120_000);
    await flush();
    expect(pulls.requests).toBe(5);
    pulls.up = true;
    environment.goOnline();
    await until(() => pulls.requests === 6 && engine.getStatus().state === 'idle');

    // A success reset the backoff: the next failure waits 1 s again.
    pulls.up = false;
    environment.wake();
    await until(() => pulls.requests === 7 && engine.getStatus().state === 'error');
    await vi.advanceTimersByTimeAsync(1000);
    await flush();
    expect(pulls.requests).toBe(8);
  });

  it('pushes again with backoff after an error result, without a tight loop', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
    const environment = manualEnvironment();
    const pulls = pullEndpoint();
    const { db, engine } = await openTab({ environment, send: server.send, sendPull: pulls.send });
    const handle = await engine.mutate('issue.set_status', { issue_id: ISSUE, status: 'done' });
    server.failures.set(handle.mutationId, 2);
    engine.start();
    // The retry is scheduled when the status turns to error.
    await until(() => server.requests.length === 1 && engine.getStatus().state === 'error');
    await vi.advanceTimersByTimeAsync(999);
    await flush();
    expect(server.requests).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    // The next retry is waiting: the pull timer and the retry timer.
    await until(() => server.requests.length === 2 && vi.getTimerCount() === 2);
    await vi.advanceTimersByTimeAsync(1999);
    await flush();
    expect(server.requests).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    await until(() => server.requests.length === 3);
    await expect(handle.settled).resolves.toMatchObject({ status: 'applied' });
    await until(() => engine.getStatus().state === 'idle');
    expect((await readQueue(db)).filter((entry) => entry.state === 'pending')).toEqual([]);
  });

  it('honours Retry-After', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
    const environment = manualEnvironment();
    const pulls = pullEndpoint();
    pulls.up = false;
    pulls.error = () =>
      new ApiRequestError('Too many requests', { code: 'rate_limited', status: 429, retryAfterSeconds: 10 });
    const { engine } = await openTab({ environment, send: server.send, sendPull: pulls.send });
    engine.start();
    await until(() => pulls.requests === 1 && engine.getStatus().state === 'error');
    await vi.advanceTimersByTimeAsync(9_999);
    await flush();
    expect(pulls.requests).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    await until(() => pulls.requests === 2);
  });

  it('stops at a 401, keeps the queue, and pushes it once the person signs in again', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
    const environment = manualEnvironment();
    const pulls = pullEndpoint();
    pulls.up = false;
    pulls.error = unauthorized;
    server.failWith = unauthorized();
    const onUnauthorized = vi.fn();
    const expired = await openTab({ environment, send: server.send, sendPull: pulls.send, onUnauthorized });
    const handle = await expired.engine.mutate('issue.set_status', { issue_id: ISSUE, status: 'done' });
    expired.engine.start();
    await until(() => expired.engine.getStatus().stopped === 'unauthorized');

    // Stopped: no retries, no rounds on wake-ups, the queue and the local copy as they were.
    await vi.advanceTimersByTimeAsync(300_000);
    environment.wake();
    await flush();
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
    expect(expired.engine.canMutate).toBe(false);
    expect(pulls.requests).toBeLessThanOrEqual(1);
    expect((await readQueue(expired.db)).map((entry) => entry.mutation_id)).toEqual([handle.mutationId]);
    expect(await expired.db.issue.count()).toBe(1);
    expect(server.requests).toEqual([]);
    expired.engine.close();
    expired.db.close();
    tabs = tabs.filter((tab) => tab !== expired);

    // Signed in again as the same person: the next engine on the same database pushes the queue.
    server.failWith = null;
    pulls.up = true;
    const back = await openTab({ environment: manualEnvironment(), send: server.send, sendPull: pulls.send });
    expect(back.store.row('issue', ISSUE)?.status).toBe('done');
    back.engine.start();
    await until(() => server.requests.length === 1);
    expect(server.requests).toEqual([[handle.mutationId]]);
    await until(() => back.engine.getStatus().state === 'idle');
  });

  it('stops at a 404 not_found, the person was removed from the workspace, and says so once', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
    const environment = manualEnvironment();
    const pulls = pullEndpoint();
    pulls.up = false;
    pulls.error = removed;
    const onRemoved = vi.fn();
    const onUnauthorized = vi.fn();
    const tab = await openTab({ environment, send: server.send, sendPull: pulls.send, onRemoved, onUnauthorized });
    tab.engine.start();
    await until(() => tab.engine.getStatus().stopped === 'removed');

    // Stopped for good: no retries and no rounds on wake-ups. Deleting the database is the caller's.
    await vi.advanceTimersByTimeAsync(300_000);
    environment.wake();
    await flush();
    expect(onRemoved).toHaveBeenCalledTimes(1);
    expect(onUnauthorized).not.toHaveBeenCalled();
    expect(tab.engine.canMutate).toBe(false);
    expect(pulls.requests).toBeLessThanOrEqual(1);
  });

  it('does not treat a 404 from a proxy, or a network error, as removal', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
    const environment = manualEnvironment();
    const pulls = pullEndpoint();
    pulls.up = false;
    pulls.error = () =>
      new ApiRequestError('The server answered 404 with an unexpected body', { code: 'invalid_response', status: 404 });
    const onRemoved = vi.fn();
    const tab = await openTab({ environment, send: server.send, sendPull: pulls.send, onRemoved });
    tab.engine.start();
    await until(() => tab.engine.getStatus().state === 'error');
    expect(tab.engine.getStatus().stopped).toBeNull();
    expect(onRemoved).not.toHaveBeenCalled();
  });

  it('stops at a 400, a client bug, and reports it', async () => {
    const report = vi.fn();
    vi.stubGlobal('reportError', report);
    const pulls = pullEndpoint();
    pulls.up = false;
    pulls.error = () => new ApiRequestError('The request is not valid', { code: 'validation_failed', status: 400 });
    const { engine } = await openTab({ environment: manualEnvironment(), send: server.send, sendPull: pulls.send });
    engine.start();
    await until(() => engine.getStatus().stopped === 'client_error');
    expect(engine.getStatus().state).toBe('error');
    expect(report).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });
});
