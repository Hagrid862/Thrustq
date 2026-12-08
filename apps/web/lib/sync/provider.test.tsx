// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiRequestError } from '../api/error';
import { applyPullChanges, enqueueMutation, listLocalDatabases, openLocalDatabase, uuid7 } from '../local-db';
import { ANA, BEN, id, pull, rows, upsert, useFreshIndexedDb, WEB, WORKSPACE } from '../local-db/testing';
import { useIssue, useStoreStatus } from '../store/hooks';
import type { Store } from '../store/store';
import { type ManualEnvironment, manualEnvironment } from './environment';
import { SyncProvider, useSyncEngine } from './provider';
import { openWorkspaceSync, type SyncIdentity, writeIdentityHint } from './start';

const ISSUE = id('d1');
const ana = { userId: ANA, workspaceId: WORKSPACE };
const ben = { userId: BEN, workspaceId: WORKSPACE };

function Probe() {
  const status = useStoreStatus();
  const issue = useIssue(ISSUE);
  const engine = useSyncEngine();
  return (
    <p>
      {status} {issue?.title ?? 'no issue'} {engine ? 'syncing' : 'no engine'}
    </p>
  );
}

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
async function open(identity: SyncIdentity, store: Store) {
  opened.push(identity);
  const copy = await openWorkspaceSync(identity, store, {
    send: (_request, signal) => {
      sent.push({ kind: 'push', userId: identity.userId });
      return untilAborted(signal);
    },
    sendPull: (_request, signal) => {
      sent.push({ kind: 'pull', userId: identity.userId });
      return untilAborted(signal);
    },
    pushDelay: 0,
    environment: loop,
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

const offline = () => new ApiRequestError('Network error', { code: 'network_error', status: 0 });
const signedOut = () => new ApiRequestError('Sign in', { code: 'unauthorized', status: 401 });

describe('SyncProvider', () => {
  beforeEach(() => {
    useFreshIndexedDb();
    localStorage.clear();
    opened.length = 0;
    stopped.length = 0;
    sent.length = 0;
    loop = manualEnvironment();
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  function renderProvider(identify: (slug: string) => Promise<SyncIdentity | null>) {
    return render(
      <SyncProvider workspace="acme" identify={identify} open={open} environment={loop}>
        <Probe />
      </SyncProvider>,
    );
  }

  it("shows the last person's local copy without waiting for the network, read-only and sending nothing", async () => {
    await seedLocalCopy();
    writeIdentityHint('acme', ana);
    renderProvider(never);
    expect(screen.getByText(/loading/)).toBeDefined();
    await waitFor(() => expect(screen.getByText('ready Issue 1 no engine')).toBeDefined());
    expect(opened).toEqual([ana]);
    await sleep(100);
    expect(sent).toEqual([]);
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

    me.answer(ben);
    await waitFor(() => expect(screen.getByText('ready no issue syncing')).toBeDefined());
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
    expect(stopped).toEqual([ana]);
    loop.wake();
    await sleep(100);
    expect(me.calls).toBe(1);
    expect(sent).toEqual([]);
    expect((await listLocalDatabases()).map((database) => database.userId)).toEqual([ANA]);
  });

  it('hides the local copy when the person is signed in to another workspace', async () => {
    await seedLocalCopy();
    writeIdentityHint('acme', ana);
    const me = pendingIdentify();
    renderProvider(me.identify);
    await waitFor(() => expect(screen.getByText('ready Issue 1 no engine')).toBeDefined());

    me.answer(null);
    await waitFor(() => expect(screen.getByText('loading no issue no engine')).toBeDefined());
    await sleep(50);
    expect(sent).toEqual([]);
    expect((await listLocalDatabases()).map((database) => database.userId)).toEqual([ANA]);
  });

  it('stops sync when it unmounts', async () => {
    writeIdentityHint('acme', ana);
    await seedLocalCopy();
    const { unmount } = renderProvider(async () => ana);
    await waitFor(() => expect(screen.getByText(/syncing/)).toBeDefined());
    unmount();
    await waitFor(() => expect(stopped).toEqual([ana]));
  });

  it('does nothing without IndexedDB', async () => {
    vi.stubGlobal('indexedDB', undefined);
    const identify = vi.fn(never);
    renderProvider(identify);
    expect(screen.getByText('loading no issue no engine')).toBeDefined();
    expect(identify).not.toHaveBeenCalled();
  });
});
