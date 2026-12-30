// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { Dexie } from 'dexie';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiRequestError } from '../api/error';
import {
  applyPullChanges,
  deleteAllLocalDatabases,
  enqueueMutation,
  listLocalDatabases,
  openLocalDatabase,
  uuid7,
} from '../local-db';
import { LOCAL_SCHEMA_VERSION, storeDefinitions } from '../local-db/schema';
import { ANA, BEN, id, pull, rows, upsert, useFreshIndexedDb, WEB, WORKSPACE } from '../local-db/testing';
import { useIssue, useStoreStatus } from '../store/hooks';
import type { Store } from '../store/store';
import { type ManualEnvironment, manualEnvironment } from './environment';
import { markSignIn } from './identity-hint';
import type { SyncLock } from './lock';
import {
  SyncProvider,
  useCanEdit,
  useLocalCopyProblem,
  useNoWorkspaceAccess,
  useSyncEngine,
  useSyncIdentity,
  useSyncStatus,
} from './provider';
import {
  discardConflictedCopy,
  openWorkspaceSync,
  type StartOptions,
  type SyncIdentity,
  writeIdentityHint,
} from './start';
import { HAND_OVER_EVENT } from './upgrade';

const ISSUE = id('d1');
const ana = { userId: ANA, workspaceId: WORKSPACE };
const ben = { userId: BEN, workspaceId: WORKSPACE };

function Probe() {
  const status = useStoreStatus();
  const issue = useIssue(ISSUE);
  const engine = useSyncEngine();
  const sync = useSyncStatus();
  const canEdit = useCanEdit();
  const identity = useSyncIdentity();
  const { problem } = useLocalCopyProblem();
  const noAccess = useNoWorkspaceAccess();
  return (
    <>
      <p data-testid="access">{noAccess ? 'none' : 'open'}</p>
      <p data-testid="problem">{problem ?? 'none'}</p>
      <p data-testid="who">{identity ? identity.userId : 'nobody'}</p>
      <p>
        {status} {issue?.title ?? 'no issue'} {engine ? 'syncing' : 'no engine'}
      </p>
      <p data-testid="sync">
        {sync.state} {sync.pending} {canEdit ? 'editable' : 'read-only'}
      </p>
    </>
  );
}

/**
 * A sync lock of this test's own: each test stands for a fresh browser, and an engine an earlier test left closing
 * must not hold the lock of a database with the same name.
 */
function freshLock(): SyncLock {
  let tail: Promise<unknown> = Promise.resolve();
  return (_name, run) => {
    const result = tail.then(run, run);
    tail = result.catch(() => undefined);
    return result;
  };
}
let lock: SyncLock = freshLock();

/** While set, pushes fail with it at once (a `401`), instead of never answering. */
let pushFailure: unknown = null;

const opened: SyncIdentity[] = [];
const stopped: SyncIdentity[] = [];
/** Every push and pull request sent, with the database it was sent for. */
const sent: { kind: 'push' | 'pull'; userId: string }[] = [];
let loop: ManualEnvironment;

/** A request that never answers, but lets go of the sync lock when the engine closes. */
function untilAborted(signal: AbortSignal): Promise<never> {
  return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
}

/** The real open, with endpoints that count requests and never answer, and a loop that doesn't wake by itself. */
async function open(identity: SyncIdentity, store: Store, options: StartOptions = {}) {
  opened.push(identity);
  const copy = await openWorkspaceSync(identity, store, {
    ...options,
    send: (_request, signal) => {
      sent.push({ kind: 'push', userId: identity.userId });
      if (pushFailure !== null) return Promise.reject(pushFailure);
      return untilAborted(signal);
    },
    sendPull: (_request, signal) => {
      sent.push({ kind: 'pull', userId: identity.userId });
      return untilAborted(signal);
    },
    pushDelay: 0,
    environment: loop,
    lock,
  });
  return {
    ...copy,
    stop: () => {
      stopped.push(identity);
      copy.stop();
    },
  };
}

/** A local copy of Ana's, as an earlier visit left it, with one change she made offline still queued. */
async function seedLocalCopy(userId = ANA) {
  const { db } = await openLocalDatabase(userId, WORKSPACE);
  await applyPullChanges(
    db,
    pull('1', [upsert('project', rows.project(WEB, 'WEB')), upsert('issue', rows.issue(ISSUE, WEB, 1))]),
    { resultMarkAtSend: 0 },
  );
  await enqueueMutation(db, {
    mutation_id: uuid7(),
    name: 'issue.set_status',
    args: { issue_id: ISSUE, status: 'done' },
  });
  db.close();
}

/** For the waits of a test that runs two providers one after the other: room under a loaded test run. */
const slow = { timeout: 5000 };

const never = () => new Promise<null>(() => {});
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** An `identify` the test answers or fails by hand, counting the calls. */
function pendingIdentify() {
  const control = {
    calls: 0,
    answer: (_identity: SyncIdentity | null) => {},
    fail: (_error: unknown) => {},
    identify: () =>
      new Promise<SyncIdentity | null>((resolve, reject) => {
        control.calls++;
        control.answer = resolve;
        control.fail = reject;
      }),
  };
  return control;
}

const navigate = vi.fn();
const reload = vi.fn();
const offline = () => new ApiRequestError('Network error', { code: 'network_error', status: 0 });
const removed = () => new ApiRequestError('Not found', { code: 'not_found', status: 404 });
const signedOut = () => new ApiRequestError('Sign in', { code: 'unauthorized', status: 401 });

describe('SyncProvider', () => {
  beforeEach(() => {
    useFreshIndexedDb();
    localStorage.clear();
    opened.length = 0;
    stopped.length = 0;
    sent.length = 0;
    loop = manualEnvironment();
    pushFailure = null;
    lock = freshLock();
    navigate.mockClear();
    reload.mockClear();
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  function renderProvider(identify: (slug: string) => Promise<SyncIdentity | null>) {
    return render(
      <SyncProvider
        workspace="acme"
        identify={identify}
        open={opening}
        environment={loop}
        navigate={navigate}
        reload={reload}
      >
        <Probe />
      </SyncProvider>,
    );
  }
  let opening = open;
  beforeEach(() => {
    opening = open;
  });
  const problem = () => screen.getByTestId('problem').textContent;
  const otherTab = () => `thrustq:${ANA}:${WORKSPACE}`;

  it('says when the local copy cannot be opened, and tries again on a wake-up', async () => {
    vi.stubGlobal('reportError', vi.fn());
    let broken = true;
    opening = async (identity, store, options) => {
      if (broken) throw new DOMException('full', 'QuotaExceededError');
      return open(identity, store, options);
    };
    renderProvider(async () => ana);
    await waitFor(() => expect(problem()).toBe('unavailable'), slow);
    expect(screen.getByText('loading no issue no engine')).toBeDefined();

    loop.wake();
    await sleep(50);
    expect(problem()).toBe('unavailable');

    broken = false;
    loop.wake();
    await waitFor(() => expect(screen.getByText('ready no issue syncing')).toBeDefined(), slow);
    expect(problem()).toBe('none');
  });

  it('drops the copy from the screen when another tab deletes the database', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await seedLocalCopy();
    writeIdentityHint('acme', ana);
    renderProvider(async () => ana);
    await waitFor(() => expect(screen.getByText('ready Issue 1 syncing')).toBeDefined(), slow);

    await Dexie.delete(otherTab());
    await waitFor(() => expect(problem()).toBe('deleted'), slow);
    expect(screen.getByText('loading no issue no engine')).toBeDefined();
    loop.wake();
    await sleep(50);
    expect(await listLocalDatabases()).toEqual([]);
    expect(reload).not.toHaveBeenCalled();
  });

  it('loads the page again when the change of the hint comes after the deletion it explains', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await seedLocalCopy();
    writeIdentityHint('acme', ana);
    renderProvider(async () => ana);
    await waitFor(() => expect(screen.getByText('ready Issue 1 syncing')).toBeDefined(), slow);

    await Dexie.delete(otherTab());
    await waitFor(() => expect(problem()).toBe('deleted'), slow);
    expect(navigate).not.toHaveBeenCalled();

    localStorage.removeItem('thrustq:workspace:acme');
    window.dispatchEvent(new StorageEvent('storage', { key: 'thrustq:workspace:acme' }));
    await waitFor(() => expect(navigate).toHaveBeenCalledOnce(), slow);
  });

  it('says nothing when the delete is a sign-out in another tab', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await seedLocalCopy();
    writeIdentityHint('acme', ana);
    renderProvider(async () => ana);
    await waitFor(() => expect(screen.getByText('ready Issue 1 syncing')).toBeDefined(), slow);

    localStorage.setItem('thrustq:sign-out-pending', '1');
    await Dexie.delete(otherTab());
    await waitFor(() => expect(screen.getByText('loading no issue no engine')).toBeDefined(), slow);
    expect(problem()).toBe('none');
  });

  it('stops and reloads when a newer build upgrades the database', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await seedLocalCopy();
    writeIdentityHint('acme', ana);
    renderProvider(async () => ana);
    await waitFor(() => expect(screen.getByText('ready Issue 1 syncing')).toBeDefined(), slow);

    const newer = new Dexie(otherTab());
    newer.version(LOCAL_SCHEMA_VERSION + 1).stores({ newer: 'id' });
    await newer.open();
    await waitFor(() => expect(reload).toHaveBeenCalledOnce(), slow);
    expect(problem()).toBe('updated');
    expect(screen.getByText('loading no issue no engine')).toBeDefined();
    expect(stopped).toEqual([ana]);
    newer.close();
  });

  it('works with a database a rolled back build left newer than the code', async () => {
    const newer = new Dexie(otherTab());
    newer.version(LOCAL_SCHEMA_VERSION + 1).stores(storeDefinitions());
    await newer.open();
    newer.close();
    writeIdentityHint('acme', ana);
    renderProvider(async () => ana);
    await waitFor(() => expect(screen.getByText('ready no issue syncing')).toBeDefined(), slow);
    await sleep(50);
    expect(problem()).toBe('none');
    expect(reload).not.toHaveBeenCalled();
  });

  it('asks for typed text while the queue still takes it, before an upgrade closes the database', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await seedLocalCopy();
    let engine: ReturnType<typeof useSyncEngine> = null;
    opening = async (identity, store, options) => {
      const copy = await open(identity, store, options);
      engine = copy.engine;
      return copy;
    };
    renderProvider(async () => ana);
    await waitFor(() => expect(screen.getByText('ready Issue 1 syncing')).toBeDefined(), slow);
    const handOver = () => {
      void engine
        ?.mutate('issue.set_description', { issue_id: ISSUE, description: 'the last words', base_version: 0 })
        .catch(() => {});
    };
    window.addEventListener(HAND_OVER_EVENT, handOver, { once: true });

    const newer = new Dexie(otherTab());
    newer.version(LOCAL_SCHEMA_VERSION + 1).stores(storeDefinitions());
    await newer.open();
    await waitFor(() => expect(problem()).toBe('updated'), slow);
    // In the queue, or in its copy that the next page puts there (#566).
    await waitFor(async () => {
      const queued = JSON.stringify(await newer.table('queue').toArray()) + JSON.stringify({ ...localStorage });
      expect(queued).toContain('the last words');
    });
    newer.close();
  });

  it('says it is offline while the server cannot be reached, and asks again by itself', async () => {
    await seedLocalCopy();
    writeIdentityHint('acme', ana);
    const me = pendingIdentify();
    renderProvider(me.identify);
    await waitFor(() => expect(screen.getByText('ready Issue 1 no engine')).toBeDefined());
    me.fail(offline());
    await waitFor(() => expect(screen.getByTestId('sync').textContent).toBe('offline 0 read-only'));

    // No wake-up: the backoff's first delay is one second.
    await waitFor(() => expect(me.calls).toBe(2), slow);
    me.answer(ana);
    await waitFor(() => expect(screen.getByText('ready Issue 1 syncing')).toBeDefined(), slow);
  });

  it("shows the last person's local copy without waiting for the network, read-only and sending nothing", async () => {
    await seedLocalCopy();
    writeIdentityHint('acme', ana);
    renderProvider(never);
    expect(screen.getByText(/loading/)).toBeDefined();
    await waitFor(() => expect(screen.getByText('ready Issue 1 no engine')).toBeDefined());
    expect(opened).toEqual([ana]);
    await sleep(100);
    expect(sent).toEqual([]);
    // The sidebar reads whose teams to list from this, before the network answers.
    expect(screen.getByTestId('who').textContent).toBe(ANA);
  });

  it('sends no push and no pull before /api/auth/me confirms the person, then syncs', async () => {
    await seedLocalCopy();
    writeIdentityHint('acme', ana);
    const me = pendingIdentify();
    renderProvider(me.identify);
    await waitFor(() => expect(screen.getByText('ready Issue 1 no engine')).toBeDefined());
    loop.wake(); // A wake-up while /api/auth/me is still open doesn't start anything either.
    await sleep(100);
    expect(sent).toEqual([]);

    me.answer(ana);
    await waitFor(() => expect(screen.getByText('ready Issue 1 syncing')).toBeDefined());
    // The queued change goes first, then the pull, both for Ana.
    await waitFor(() => expect(sent).toEqual([{ kind: 'push', userId: ANA }]));
    expect(opened).toEqual([ana]);
    expect(me.calls).toBe(1);
  });

  it('waits for /api/auth/me when there is no local copy, then remembers who it was', async () => {
    const me = pendingIdentify();
    writeIdentityHint('acme', ana); // A hint without a local database is not enough.
    renderProvider(me.identify);
    await sleep(20);
    expect(opened).toEqual([]);
    expect(screen.getByTestId('who').textContent).toBe('nobody');

    me.answer(ben);
    await waitFor(() => expect(screen.getByText('ready no issue syncing')).toBeDefined());
    expect(screen.getByTestId('who').textContent).toBe(BEN);
    expect(opened).toEqual([ben]);
    await waitFor(() => expect(sent).toEqual([{ kind: 'pull', userId: BEN }]));
    expect(JSON.parse(localStorage.getItem('thrustq:workspace:acme') ?? 'null')).toEqual(ben);
  });

  it("never syncs the remembered person's copy when someone else is signed in, and deletes it", async () => {
    await seedLocalCopy();
    writeIdentityHint('acme', ana);
    const me = pendingIdentify();
    renderProvider(me.identify);
    await waitFor(() => expect(screen.getByText('ready Issue 1 no engine')).toBeDefined());

    me.answer(ben);
    await waitFor(() => expect(screen.getByText('ready no issue syncing')).toBeDefined());
    expect(opened).toEqual([ana, ben]);
    expect(stopped).toEqual([ana]);
    expect(screen.getByTestId('who').textContent).toBe(BEN);
    // Ana's queue was never pushed; Ben's pull went to Ben's database only.
    await waitFor(() => expect(sent).toEqual([{ kind: 'pull', userId: BEN }]));
    // The other person's local database is gone, queue included (sync-protocol.md, `401`).
    expect((await listLocalDatabases()).map((database) => database.userId)).toEqual([BEN]);
  });

  it('keeps the local copy on screen offline, sends nothing, and asks again on the next wake-up', async () => {
    await seedLocalCopy();
    writeIdentityHint('acme', ana);
    const me = pendingIdentify();
    renderProvider(me.identify);
    await waitFor(() => expect(screen.getByText('ready Issue 1 no engine')).toBeDefined());
    me.fail(offline());
    await sleep(100);
    expect(screen.getByText('ready Issue 1 no engine')).toBeDefined();
    expect(sent).toEqual([]);

    loop.wake();
    expect(me.calls).toBe(2);
    me.answer(ana);
    await waitFor(() => expect(screen.getByText('ready Issue 1 syncing')).toBeDefined());
    await waitFor(() => expect(sent).toEqual([{ kind: 'push', userId: ANA }]));
    expect(opened).toEqual([ana]);
  });

  it('hides the local copy on a 401, sends nothing and keeps it on disk', async () => {
    await seedLocalCopy();
    writeIdentityHint('acme', ana);
    const me = pendingIdentify();
    renderProvider(me.identify);
    await waitFor(() => expect(screen.getByText('ready Issue 1 no engine')).toBeDefined());

    me.fail(signedOut());
    await waitFor(() => expect(screen.getByText('loading no issue no engine')).toBeDefined());
    expect(screen.getByTestId('who').textContent).toBe('nobody');
    // The copy can be on screen while the rest of it is read: it is closed once that is done.
    await waitFor(() => expect(stopped).toEqual([ana]));
    loop.wake();
    await sleep(100);
    expect(me.calls).toBe(1);
    expect(sent).toEqual([]);
    expect((await listLocalDatabases()).map((database) => database.userId)).toEqual([ANA]);
  });

  it('is read-only until the person is confirmed, then editable with the queue counted', async () => {
    await seedLocalCopy();
    writeIdentityHint('acme', ana);
    const me = pendingIdentify();
    renderProvider(me.identify);
    await waitFor(() => expect(screen.getByText('ready Issue 1 no engine')).toBeDefined());
    expect(screen.getByTestId('sync').textContent).toBe('idle 0 read-only');

    me.answer(ana);
    await waitFor(() => expect(screen.getByTestId('sync').textContent).toBe('syncing 1 editable'));
  });

  it('stops sync at a 401 from a push, hides the copy and keeps its queue for the next sign-in', async () => {
    await seedLocalCopy();
    writeIdentityHint('acme', ana);
    pushFailure = signedOut();
    const first = renderProvider(async () => ana);
    await waitFor(() => expect(sent).toEqual([{ kind: 'push', userId: ANA }]), slow);
    await waitFor(() => expect(stopped).toEqual([ana]), slow);
    expect(screen.getByText('loading no issue no engine')).toBeDefined();
    loop.wake();
    await sleep(50);
    expect(sent).toEqual([{ kind: 'push', userId: ANA }]);
    first.unmount();

    // Signed in again as Ana: the next provider opens the same copy and pushes the queued change again.
    const { db } = await openLocalDatabase(ANA, WORKSPACE);
    expect(await db.queue.count()).toBe(1);
    db.close();
    pushFailure = null;
    renderProvider(async () => ana);
    await waitFor(() => expect(screen.getByText('ready Issue 1 syncing')).toBeDefined(), slow);
    await waitFor(() => expect(sent.filter((request) => request.kind === 'push')).toHaveLength(2), slow);
  }, 20_000);

  it('deletes the whole local database, queue included, when a push answers 404 (removed from the workspace)', async () => {
    await seedLocalCopy();
    writeIdentityHint('acme', ana);
    pushFailure = removed();
    renderProvider(async () => ana);
    await waitFor(() => expect(navigate).toHaveBeenCalledExactlyOnceWith('/'), slow);
    expect(stopped).toEqual([ana]);
    expect(await listLocalDatabases()).toEqual([]);
    expect(localStorage.getItem('thrustq:workspace:acme')).toBeNull();
    expect(screen.getByText('loading no issue no engine')).toBeDefined();
  }, 20_000);

  const conflict = () => new ApiRequestError('Another person', { code: 'conflict', status: 409 });

  /** The `client_id` of Ana's database, and how much it has queued. */
  async function anasCopy() {
    const { db } = await openLocalDatabase(ANA, WORKSPACE);
    const meta = await db.meta.get('sync');
    const queued = await db.queue.count();
    db.close();
    return { clientId: meta?.client_id, queued };
  }

  it('starts a new database with a new client_id when a push answers 409 and the session names its owner', async () => {
    await seedLocalCopy();
    const before = await anasCopy();
    writeIdentityHint('acme', ana);
    pushFailure = conflict();
    const identify = vi.fn(async () => ana);
    renderProvider(identify);
    await waitFor(() => expect(opened).toEqual([ana, ana]), slow);
    await waitFor(() => expect(screen.getByText(/syncing$/)).toBeDefined(), slow);
    expect(identify).toHaveBeenCalledTimes(2);
    expect(stopped).toEqual([ana]);
    const after = await anasCopy();
    expect(after.clientId).not.toBe(before.clientId);
    expect(after.queued).toBe(0);
  }, 20_000);

  it('keeps the database at a 409 when the session no longer names its owner', async () => {
    await seedLocalCopy();
    const before = await anasCopy();
    writeIdentityHint('acme', ana);
    pushFailure = conflict();
    let answers = 0;
    renderProvider(async () => (answers++ === 0 ? ana : ben));
    await waitFor(() => expect(screen.getByText('loading no issue no engine')).toBeDefined(), slow);
    await waitFor(() => expect(stopped).toEqual([ana]), slow);
    await sleep(50);
    expect(opened).toEqual([ana]);
    expect(await anasCopy()).toEqual(before);
  }, 20_000);

  it.each([
    ['is running', () => {}],
    // The other tab ended the session and took its mark away before the answer arrived; its signal is what is left.
    ['has ended', () => localStorage.removeItem('thrustq:sign-out-pending')],
  ])(
    'makes no new database after a 409 while a sign-out in another tab %s',
    async (_state, finish) => {
      await seedLocalCopy();
      writeIdentityHint('acme', ana);
      pushFailure = conflict();
      const me = pendingIdentify();
      renderProvider(me.identify);
      await waitFor(() => expect(me.calls).toBe(1));
      me.answer(ana);
      await waitFor(() => expect(me.calls).toBe(2), slow);

      localStorage.setItem('thrustq:sign-out-pending', '1');
      await deleteAllLocalDatabases();
      window.dispatchEvent(new StorageEvent('storage', { key: 'thrustq:signed-out', newValue: '1' }));
      finish();
      me.answer(ana);
      await sleep(200);

      expect(opened).toEqual([ana]);
      expect(await listLocalDatabases()).toEqual([]);
    },
    20_000,
  );

  it('opens nothing more in a tab whose copy another tab deleted while both checked the session after a 409', async () => {
    await seedLocalCopy();
    const before = await anasCopy();
    writeIdentityHint('acme', ana);
    pushFailure = conflict();
    // The second tab gets its 409 first, and its session check is still out when the first tab gets one.
    const me = pendingIdentify();
    const second = renderProvider(me.identify);
    await waitFor(() => expect(me.calls).toBe(1));
    me.answer(ana);
    await waitFor(() => expect(me.calls).toBe(2), slow);

    const first = renderProvider(async () => ana);
    const inSecond = () => within(second.container).getByTestId('problem').textContent;
    await waitFor(() => expect(inSecond()).toBe('deleted'), slow);
    pushFailure = null;
    await waitFor(() => expect(within(first.container).getByText(/\ssyncing$/)).toBeDefined(), slow);
    const after = await anasCopy();
    expect(after.clientId).not.toBe(before.clientId);
    const opens = opened.length;

    me.answer(ana);
    await sleep(200);
    expect(opened).toHaveLength(opens);
    expect(inSecond()).toBe('deleted');
    expect(within(second.container).getByText('loading no issue no engine')).toBeDefined();
    expect(within(first.container).getByTestId('problem').textContent).toBe('none');
    expect(await anasCopy()).toEqual(after);
  }, 20_000);

  it('leaves a database another tab already replaced', async () => {
    await seedLocalCopy();
    const before = await anasCopy();
    expect(await discardConflictedCopy(ana, uuid7())).toBe(false);
    expect(await anasCopy()).toEqual(before);
    expect(await discardConflictedCopy(ana, before.clientId as string)).toBe(true);
    expect(await listLocalDatabases()).toEqual([]);
  });

  it("deletes only the removed workspace's database, not one that appeared since", async () => {
    await seedLocalCopy();
    writeIdentityHint('acme', ana);
    // The push waits for the sync lock while Ben's copy appears, after Ana was confirmed.
    let release = () => {};
    void lock('held', () => new Promise<void>((resolve) => (release = resolve)));
    pushFailure = removed();
    renderProvider(async () => ana);
    await waitFor(() => expect(screen.getByText(/\ssyncing$/)).toBeDefined(), slow);
    await seedLocalCopy(BEN);
    release();
    await waitFor(() => expect(navigate).toHaveBeenCalledExactlyOnceWith('/'), slow);
    expect((await listLocalDatabases()).map((database) => database.userId)).toEqual([BEN]);
  }, 20_000);

  it('deletes nothing when someone signs in while it is forgetting the others, and loads again', async () => {
    await seedLocalCopy(BEN);
    const names = Dexie.getDatabaseNames.bind(Dexie);
    const spy = vi.spyOn(Dexie, 'getDatabaseNames').mockImplementationOnce((() => {
      markSignIn();
      return names();
    }) as typeof Dexie.getDatabaseNames);
    renderProvider(async () => ana);
    await waitFor(() => expect(navigate).toHaveBeenCalledOnce(), slow);
    expect((await listLocalDatabases()).map((database) => database.userId)).toEqual([BEN]);
    expect(opened).toEqual([]);
    spy.mockRestore();
  });

  it('opens nothing and syncs nothing while a sign-out is running', async () => {
    await seedLocalCopy();
    writeIdentityHint('acme', ana);
    localStorage.setItem('thrustq:sign-out-pending', '1');
    const me = pendingIdentify();
    renderProvider(me.identify);
    loop.wake();
    await sleep(100);
    expect(me.calls).toBe(0);
    expect(opened).toEqual([]);
    expect(sent).toEqual([]);
  });

  it('does not open a copy for an answer of /api/auth/me that arrives after a sign-out began', async () => {
    const me = pendingIdentify();
    renderProvider(me.identify);
    await waitFor(() => expect(me.calls).toBe(1));
    localStorage.setItem('thrustq:sign-out-pending', '1');
    me.answer(ana);
    await sleep(100);
    expect(opened).toEqual([]);
    expect(localStorage.getItem('thrustq:workspace:acme')).toBeNull();
  });

  it('hides the local copy when the person is signed in to another workspace', async () => {
    await seedLocalCopy();
    writeIdentityHint('acme', ana);
    const me = pendingIdentify();
    renderProvider(me.identify);
    await waitFor(() => expect(screen.getByText('ready Issue 1 no engine')).toBeDefined());

    expect(screen.getByTestId('access').textContent).toBe('open');
    me.answer(null);
    await waitFor(() => expect(screen.getByText('loading no issue no engine')).toBeDefined());
    // What is refused from now on can say why (#689).
    expect(screen.getByTestId('access').textContent).toBe('none');
    await sleep(50);
    expect(sent).toEqual([]);
    expect((await listLocalDatabases()).map((database) => database.userId)).toEqual([ANA]);
  });

  it('stops sync when it unmounts', async () => {
    writeIdentityHint('acme', ana);
    await seedLocalCopy();
    const { unmount } = renderProvider(async () => ana);
    await waitFor(() => expect(screen.getByText(/\ssyncing$/)).toBeDefined());
    unmount();
    await waitFor(() => expect(stopped).toEqual([ana]));
  });

  it('does nothing without IndexedDB', async () => {
    vi.stubGlobal('indexedDB', undefined);
    const identify = vi.fn(never);
    renderProvider(identify);
    expect(screen.getByText('loading no issue no engine')).toBeDefined();
    expect(identify).not.toHaveBeenCalled();
    expect(problem()).toBe('unavailable');
  });
});
