// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyPullChanges, openLocalDatabase } from '../local-db';
import { ANA, BEN, id, pull, rows, upsert, useFreshIndexedDb, WEB, WORKSPACE } from '../local-db/testing';
import { useIssue, useStoreStatus } from '../store/hooks';
import type { Store } from '../store/store';
import { manualEnvironment } from './environment';
import { SyncProvider, useSyncEngine } from './provider';
import { type SyncIdentity, startWorkspaceSync, writeIdentityHint } from './start';

const ISSUE = id('d1');
const ana = { userId: ANA, workspaceId: WORKSPACE };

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

const started: SyncIdentity[] = [];
const stopped: SyncIdentity[] = [];

/** The real start, with endpoints that are never reached and a loop that doesn't wake by itself. */
async function start(identity: SyncIdentity, store: Store) {
  started.push(identity);
  const running = await startWorkspaceSync(identity, store, {
    send: () => new Promise(() => {}),
    sendPull: () => new Promise(() => {}),
    environment: manualEnvironment(),
  });
  return {
    engine: running.engine,
    stop: () => {
      stopped.push(identity);
      running.stop();
    },
  };
}

/** A local copy of Ana's, as an earlier visit left it. */
async function seedLocalCopy(userId = ANA) {
  const { db } = await openLocalDatabase(userId, WORKSPACE);
  await applyPullChanges(
    db,
    pull('1', [upsert('project', rows.project(WEB, 'WEB')), upsert('issue', rows.issue(ISSUE, WEB, 1))]),
    { resultMarkAtSend: 0 },
  );
  db.close();
}

const never = () => new Promise<null>(() => {});

describe('SyncProvider', () => {
  beforeEach(() => {
    useFreshIndexedDb();
    localStorage.clear();
    started.length = 0;
    stopped.length = 0;
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("opens the last person's local copy without waiting for the network", async () => {
    await seedLocalCopy();
    writeIdentityHint('acme', ana);
    render(
      <SyncProvider workspace="acme" identify={never} start={start}>
        <Probe />
      </SyncProvider>,
    );
    expect(screen.getByText(/loading/)).toBeDefined();
    await waitFor(() => expect(screen.getByText('ready Issue 1 syncing')).toBeDefined());
    expect(started).toEqual([ana]);
  });

  it('waits for /api/auth/me when there is no local copy, then remembers who it was', async () => {
    let answer: (identity: SyncIdentity) => void = () => {};
    const identify = () => new Promise<SyncIdentity>((resolve) => (answer = resolve));
    writeIdentityHint('acme', ana); // A hint without a local database is not enough.
    render(
      <SyncProvider workspace="acme" identify={identify} start={start}>
        <Probe />
      </SyncProvider>,
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(started).toEqual([]);

    answer({ userId: BEN, workspaceId: WORKSPACE });
    await waitFor(() => expect(screen.getByText('ready no issue syncing')).toBeDefined());
    expect(started).toEqual([{ userId: BEN, workspaceId: WORKSPACE }]);
    expect(JSON.parse(localStorage.getItem('thrustq:workspace:acme') ?? 'null')).toEqual({
      userId: BEN,
      workspaceId: WORKSPACE,
    });
  });

  it('restarts with the person /api/auth/me names when the hint was someone else', async () => {
    await seedLocalCopy();
    writeIdentityHint('acme', ana);
    let answer: (identity: SyncIdentity) => void = () => {};
    const identify = () => new Promise<SyncIdentity>((resolve) => (answer = resolve));
    render(
      <SyncProvider workspace="acme" identify={identify} start={start}>
        <Probe />
      </SyncProvider>,
    );
    await waitFor(() => expect(screen.getByText('ready Issue 1 syncing')).toBeDefined());

    answer({ userId: BEN, workspaceId: WORKSPACE });
    await waitFor(() => expect(screen.getByText('ready no issue syncing')).toBeDefined());
    expect(started).toEqual([ana, { userId: BEN, workspaceId: WORKSPACE }]);
    expect(stopped).toEqual([ana]);
  });

  it('stops sync when it unmounts', async () => {
    writeIdentityHint('acme', ana);
    await seedLocalCopy();
    const { unmount } = render(
      <SyncProvider workspace="acme" identify={never} start={start}>
        <Probe />
      </SyncProvider>,
    );
    await waitFor(() => expect(started).toHaveLength(1));
    await waitFor(() => expect(screen.getByText(/syncing/)).toBeDefined());
    unmount();
    await waitFor(() => expect(stopped).toEqual([ana]));
  });

  it('does nothing without IndexedDB', async () => {
    vi.stubGlobal('indexedDB', undefined);
    const identify = vi.fn(never);
    render(
      <SyncProvider workspace="acme" identify={identify} start={start}>
        <Probe />
      </SyncProvider>,
    );
    expect(screen.getByText('loading no issue no engine')).toBeDefined();
    expect(identify).not.toHaveBeenCalled();
  });
});
