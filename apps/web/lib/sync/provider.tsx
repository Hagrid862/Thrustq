'use client';

/**
 * Opens the workspace's local copy at this address and gives its store to the pages; syncs it once the person is
 * confirmed (#167). Renders its children at once: the store is `loading` until a local copy is read.
 *
 * When this browser has a local copy of the person signed in here last time (the identity hint), it is read at once,
 * so the first paint doesn't wait for the network, but read-only: no engine for `mutate`, nothing pushed or pulled.
 * Sync starts only when `GET /api/auth/me` names the same person and workspace. When it names someone else, the
 * remembered copy goes off screen without a single request, every other person's local database is deleted
 * (sync-protocol.md, `401` in Request errors) and the confirmed person's own copy opens and syncs. A `401` (the API client
 * sends the person to sign-in) or a person signed in to another workspace hides the copy and keeps it on disk.
 * A `404` from a push or pull (removed from the workspace) deletes the whole local database, queue included, and opens
 * the start page. A push answered `409` (the database's `client_id` belongs to someone else there) asks who is signed
 * in again, and only when it is still the copy's owner deletes the database and starts a new one.
 * While a sign-out runs (F21, `lib/auth/sign-out.ts`) nothing opens and nothing syncs.
 * Offline, the remembered copy stays on screen, read-only, and `/api/auth/me` is asked again on the next wake-up
 * (focus, the tab showing, the connection back).
 */
import { createContext, type ReactNode, useContext, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { api } from '../api/client';
import { ApiRequestError } from '../api/error';
import { isSignOutPending, onSignedOutElsewhere } from '../auth/sign-out-state';
import { deleteLocalDatabase } from '../local-db';
import { safeReportError } from '../report-error';
import { StoreProvider } from '../store/hooks';
import { Store } from '../store/store';
import { toast } from '../toast';
import { type ConnectionGuard, connectionGuard } from './connection-guard';
import type { SyncEngine } from './engine';
import { browserEnvironment, type SyncEnvironment } from './environment';
import {
  clearIdentityHint,
  discardConflictedCopy,
  forgetOtherPeople,
  hasLocalDatabase,
  type OpenedSync,
  openWorkspaceSync,
  readIdentityHint,
  type StartOptions,
  type SyncIdentity,
  writeIdentityHint,
} from './start';
import type { SyncStatus } from './status';

const SyncEngineContext = createContext<SyncEngine | null>(null);

/** Gives a subtree an engine directly: for tests and stories. `SyncProvider` provides the real one. */
export const SyncEngineProvider = SyncEngineContext.Provider;

const SyncIdentityContext = createContext<SyncIdentity | null>(null);

/** Gives a subtree an identity directly: for tests and stories. `SyncProvider` provides the real one. */
export const SyncIdentityProvider = SyncIdentityContext.Provider;

/**
 * Who the open local copy belongs to (the person and their workspace), for the pages that read their own rows: the
 * sidebar's teams and role. The remembered person's while their copy is read-only, the confirmed one's after
 * `/api/auth/me` answered; `null` while no copy is open (and after it is hidden).
 */
export function useSyncIdentity(): SyncIdentity | null {
  return useContext(SyncIdentityContext);
}

/** The running sync engine, for `mutate`; `null` until `/api/auth/me` confirmed the person and their copy is loaded. */
export function useSyncEngine(): SyncEngine | null {
  return useContext(SyncEngineContext);
}

const readOnlyOnline: SyncStatus = { state: 'idle', pending: 0, stopped: null, hasCopy: false };
const readOnlyOffline: SyncStatus = { ...readOnlyOnline, state: 'offline' };

const browserOnline = () => typeof navigator === 'undefined' || navigator.onLine !== false;

function subscribeToConnection(listener: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  window.addEventListener('online', listener);
  window.addEventListener('offline', listener);
  return () => {
    window.removeEventListener('online', listener);
    window.removeEventListener('offline', listener);
  };
}

const noEngine = {
  subscribe: subscribeToConnection,
  get: () => (browserOnline() ? readOnlyOnline : readOnlyOffline),
};

/**
 * The sync status for the indicator and pages (#168): `idle`, `syncing`, `offline` (with the pending count) or
 * `error`. Without an engine (the copy is read-only until `/api/auth/me` confirms the person, or there is no copy) it
 * follows only the browser's connection: `offline` or `idle`, nothing pending.
 */
export function useSyncStatus(): SyncStatus {
  const engine = useSyncEngine();
  const source = useMemo(
    () =>
      engine
        ? { subscribe: (listener: () => void) => engine.subscribeStatus(listener), get: () => engine.getStatus() }
        : noEngine,
    [engine],
  );
  return useSyncExternalStore(source.subscribe, source.get, () => readOnlyOnline);
}

/**
 * Whether the person can change things now: there is a running engine (the session is confirmed and the copy
 * loaded) and sync hasn't stopped (a `401`, a client bug, an upgrade). Offline counts as editable: offline mutations
 * queue. Pages disable their edit controls while this is `false`.
 */
export function useCanEdit(): boolean {
  const engine = useSyncEngine();
  const { stopped } = useSyncStatus();
  return engine !== null && stopped === null;
}

/**
 * The guard of every online-only action (`connection-guard.ts`): `online`, `canEdit` and the reason to show while an
 * action can't run. The one place that decides, so no component compares `state` itself.
 */
export function useConnectionGuard(): ConnectionGuard {
  const engine = useSyncEngine();
  const { state, stopped } = useSyncStatus();
  return useMemo(() => connectionGuard(engine !== null, { state, stopped }), [engine, state, stopped]);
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
  /** For tests: opens a local copy without sending anything. */
  open?: (identity: SyncIdentity, store: Store, options?: StartOptions) => Promise<OpenedSync>;
  /** For tests: when to ask `/api/auth/me` again after it failed. Defaults to this tab's wake-ups. */
  environment?: SyncEnvironment;
  /** For tests: a full page load, to the start page after the person was removed from the workspace. */
  navigate?: (path: string) => void;
};

const replace = (path: string) => window.location.replace(path);

type Session = { store: Store; engine: SyncEngine | null; identity: SyncIdentity | null };

const keyOf = (identity: SyncIdentity) => `${identity.userId}:${identity.workspaceId}`;

export function SyncProvider({
  workspace,
  children,
  identify = whoIsSignedIn,
  open = openWorkspaceSync,
  environment,
  navigate = replace,
}: Props) {
  // The store of the first local copy; any later one (another person, or the copy hidden) gets a fresh store.
  const [initialStore] = useState(() => new Store());
  const [session, setSession] = useState<Session>({ store: initialStore, engine: null, identity: null });

  useEffect(() => {
    // No IndexedDB (server rendering, a test, a browser that blocks it): nothing to sync into.
    if (typeof indexedDB === 'undefined') return;
    let disposed = false;
    /** `/api/auth/me` has answered: the hint no longer opens anything. */
    let settled = false;
    let asking = false;
    /** The copy a push's `409` condemned, until the session is checked again and it is deleted. */
    let conflicted: { key: string; clientId: string } | null = null;
    /** The local copy read into `store`: the remembered person's (read-only) or the confirmed person's (syncing). */
    let current: { key: string; store: Store; opened: Promise<OpenedSync | null> } | null = null;

    // Another tab signed out: an answer still on its way opens nothing. Its pending mark may be gone by then.
    let signedOutElsewhere = false;
    const stopListening = onSignedOutElsewhere(() => {
      signedOutElsewhere = true;
    });
    const signingOut = () => signedOutElsewhere || isSignOutPending();

    const openCopy = (identity: SyncIdentity, store: Store) => {
      // A `401` from a push or pull: sync stopped, the copy and its queue stay on disk, unseen; the API client sends
      // the person to sign-in. Signed in again as the same person, the next provider pushes the queue (#84 decides
      // what sign-out deletes).
      const onUnauthorized = () => {
        if (disposed || current?.store !== store) return;
        void hide();
      };
      // A `404` from a push or pull: the person is no longer a member. The whole local database goes, queue included.
      const onRemoved = () => {
        if (disposed || current?.store !== store) return;
        void remove(identity);
      };
      const onConflict = (clientId: string) => {
        if (disposed || current?.store !== store) return;
        conflicted = { key: keyOf(identity), clientId };
        settled = false;
        ask();
      };
      const opened = open(identity, store, { onUnauthorized, onRemoved, onConflict })
        .then((copy) => {
          if (!disposed) return copy;
          copy.stop();
          return null;
        })
        .catch((error: unknown) => {
          safeReportError(error);
          return null;
        });
      current = { key: keyOf(identity), store, opened };
      return opened;
    };

    /** Takes the copy on screen away and closes it, without a request. Its database stays on disk. */
    const hide = async () => {
      const previous = current;
      current = null;
      if (previous) setSession({ store: new Store(), engine: null, identity: null });
      (await previous?.opened)?.stop();
    };

    /** Removed from the workspace (ADR 0002, point 3): closes the copy, deletes its database and leaves for the start page. */
    const remove = async (identity: SyncIdentity) => {
      settled = true;
      await hide();
      try {
        await deleteLocalDatabase(identity.userId, identity.workspaceId);
      } catch (error) {
        safeReportError(error);
        return;
      }
      clearIdentityHint(workspace);
      // A full page load drops what the workspace had in memory; the start page decides where the person goes (their
      // other workspace, or none).
      if (!disposed) navigate('/');
    };

    const confirm = async (identity: SyncIdentity, hint: SyncIdentity | null) => {
      if (signingOut()) return;
      writeIdentityHint(workspace, identity);
      const key = keyOf(identity);
      const remembered = current;
      if (remembered?.key === key) {
        const copy = await remembered.opened;
        if (disposed) return;
        if (copy) {
          copy.start();
          setSession({ store: remembered.store, engine: copy.engine, identity });
          return;
        }
      }
      const fresh = remembered !== null;
      await hide();
      // Someone else signed in where the hint's person was: their copy goes before anything of the new person shows.
      if (hint && hint.userId !== identity.userId) await forgetOtherPeople(identity).catch(safeReportError);
      if (disposed) return;
      const store = fresh ? new Store() : initialStore;
      const copy = await openCopy(identity, store);
      if (!copy || disposed) return;
      copy.start();
      setSession({ store, engine: copy.engine, identity });
    };

    /** `409` (spec, Request errors): the database goes, queue included, and one with a new `client_id` starts. */
    const startOver = async (identity: SyncIdentity, clientId: string) => {
      await hide();
      // A sign-out deletes every database: none may be made after it. Asked again after each wait.
      if (disposed || signingOut()) return;
      try {
        if (await discardConflictedCopy(identity, clientId)) {
          toast('Changes not yet saved on this device were removed.', { kind: 'rollback' });
        }
      } catch (error) {
        safeReportError(error);
        return;
      }
      if (disposed || signingOut()) return;
      const store = new Store();
      const copy = await openCopy(identity, store);
      if (!copy || disposed || signingOut()) return;
      copy.start();
      setSession({ store, engine: copy.engine, identity });
    };

    // A sign-out is deleting everything: nothing opens, nothing syncs, nothing is remembered again.
    if (isSignOutPending()) return;

    const hint = readIdentityHint(workspace);
    // The local copy of the person signed in last time, if this browser has it: read-only, no network needed.
    if (hint) {
      hasLocalDatabase(hint)
        .then((exists) => {
          if (!exists || settled || disposed) return;
          // Read-only until `/api/auth/me` confirms the person; their identity is known meanwhile.
          void openCopy(hint, initialStore).then((copy) => {
            if (copy && !disposed && current?.key === keyOf(hint)) {
              setSession((now) => (now.identity ? now : { ...now, identity: hint }));
            }
          });
        })
        .catch(safeReportError);
    }

    const ask = () => {
      if (settled || asking || disposed || isSignOutPending()) return;
      asking = true;
      identify(workspace)
        .then((identity) => {
          if (disposed) return;
          settled = true;
          // Signed in, but not to this workspace: show nothing of it.
          if (!identity) return hide();
          const condemned = conflicted;
          if (!condemned) return confirm(identity, hint);
          // Someone else: the copy stays on disk, unseen, as after a `401`.
          if (condemned.key !== keyOf(identity)) return hide();
          conflicted = null;
          return startOver(identity, condemned.clientId);
        })
        .catch((error: unknown) => {
          if (disposed) return;
          if (error instanceof ApiRequestError && error.status === 401) {
            // Signed out: the API client sends the person to sign-in. The copy and its queue stay on disk, unseen.
            settled = true;
            return hide();
          }
          // Offline, or the API is unwell: the remembered copy stays, read-only; ask again on the next wake-up.
          if (!(error instanceof ApiRequestError)) safeReportError(error);
        })
        .finally(() => {
          asking = false;
        });
    };
    const stopWaking = (environment ?? browserEnvironment()).onWake(ask);
    ask();

    return () => {
      disposed = true;
      stopWaking();
      stopListening();
      void current?.opened.then((copy) => copy?.stop());
    };
  }, [workspace, identify, open, environment, navigate, initialStore]);

  return (
    <StoreProvider store={session.store}>
      <SyncIdentityContext.Provider value={session.identity}>
        <SyncEngineContext.Provider value={session.engine}>{children}</SyncEngineContext.Provider>
      </SyncIdentityContext.Provider>
    </StoreProvider>
  );
}
