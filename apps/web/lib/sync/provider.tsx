'use client';

/**
 * Starts sync for the workspace at this address and gives its store to the pages (#167). Renders its children at
 * once: the store is `loading` until the local copy is read, and the local copy opens without waiting for the network
 * when this browser has one for the person signed in last time. `GET /api/auth/me` then confirms who is signed in
 * (its 401 is the API client's business); a different person or workspace restarts sync with theirs.
 */
import { createContext, type ReactNode, useContext, useEffect, useState } from 'react';
import { api } from '../api/client';
import { ApiRequestError } from '../api/error';
import { safeReportError } from '../report-error';
import { StoreProvider } from '../store/hooks';
import { Store } from '../store/store';
import type { SyncEngine } from './engine';
import {
  hasLocalDatabase,
  type RunningSync,
  readIdentityHint,
  type SyncIdentity,
  startWorkspaceSync,
  writeIdentityHint,
} from './start';

const SyncEngineContext = createContext<SyncEngine | null>(null);

/** The running sync engine, for `mutate`; `null` until the local copy is loaded. */
export function useSyncEngine(): SyncEngine | null {
  return useContext(SyncEngineContext);
}

/** Who `GET /api/auth/me` says is signed in, in this workspace; `null` when not this workspace. */
export async function whoIsSignedIn(slug: string): Promise<SyncIdentity | null> {
  const me = await api('get', '/api/auth/me');
  if (!me.workspace || me.workspace.slug !== slug) return null;
  return { userId: me.user.id, workspaceId: me.workspace.id };
}

type Props = {
  /** The workspace slug of the address. */
  workspace: string;
  children: ReactNode;
  /** For tests. */
  identify?: (slug: string) => Promise<SyncIdentity | null>;
  /** For tests. */
  start?: (identity: SyncIdentity, store: Store) => Promise<RunningSync>;
};

type Session = { store: Store; engine: SyncEngine | null };

export function SyncProvider({ workspace, children, identify = whoIsSignedIn, start = startWorkspaceSync }: Props) {
  // The store of the first identity; a later one (another person signed in) gets a fresh store.
  const [initialStore] = useState(() => new Store());
  const [session, setSession] = useState<Session>({ store: initialStore, engine: null });

  useEffect(() => {
    // No IndexedDB (server rendering, a test, a browser that blocks it): nothing to sync into.
    if (typeof indexedDB === 'undefined') return;
    let disposed = false;
    let confirmed = false;
    let current: { key: string; running: Promise<RunningSync | null> } | null = null;

    const begin = (identity: SyncIdentity) => {
      const key = `${identity.userId}:${identity.workspaceId}`;
      if (current?.key === key) return;
      const previous = current;
      const store = previous ? new Store() : initialStore;
      const running = (async () => {
        (await previous?.running)?.stop();
        if (disposed) return null;
        const started = await start(identity, store);
        if (disposed) {
          started.stop();
          return null;
        }
        setSession({ store, engine: started.engine });
        return started;
      })().catch((error: unknown) => {
        safeReportError(error);
        return null;
      });
      current = { key, running };
    };

    // The local copy of the person signed in last time, if this browser has it: no network needed.
    const hint = readIdentityHint(workspace);
    if (hint) {
      hasLocalDatabase(hint)
        .then((exists) => {
          if (exists && !confirmed && !disposed) begin(hint);
        })
        .catch(safeReportError);
    }
    identify(workspace)
      .then((identity) => {
        if (!identity || disposed) return;
        confirmed = true;
        writeIdentityHint(workspace, identity);
        begin(identity);
      })
      .catch((error: unknown) => {
        // Signed out is handled by the API client; offline keeps the local copy open.
        if (!(error instanceof ApiRequestError)) safeReportError(error);
      });

    return () => {
      disposed = true;
      void current?.running.then((running) => running?.stop());
    };
  }, [workspace, identify, start, initialStore]);

  return (
    <StoreProvider store={session.store}>
      <SyncEngineContext.Provider value={session.engine}>{children}</SyncEngineContext.Provider>
    </StoreProvider>
  );
}
