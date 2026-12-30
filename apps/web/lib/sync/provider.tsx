'use client';

/**
 * Opens the workspace's local copy at this address and gives its store to the pages; syncs it once the person is
 * confirmed (#167). Renders its children at once: the store is `loading` until a local copy is read.
 *
 * When this browser has a local copy of the person signed in here last time (the identity hint), it is read at once,
 * so the first paint doesn't wait for the network, but read-only: no engine for `mutate`, nothing pushed or pulled.
 * Sync starts only when `GET /api/auth/me` names the same person and workspace. When it names someone else, the
 * remembered copy goes off screen without a single request, and the confirmed person's own copy opens and syncs.
 * Whatever `/api/auth/me` confirms, everything this browser keeps of anyone else, and of a workspace the person is no
 * longer in, is deleted (`forgetOthers`). A `401` (the API client sends the person to sign-in) hides the copy, keeps
 * it on disk and forgets the hints, so it opens again only for a confirmed session. When another tab's answer changes
 * or forgets the hint of this address, this one closes its copy and loads the page again.
 * A `404` from a push or pull (removed from the workspace) deletes the whole local database, queue included, and opens
 * the start page. A push answered `409` (the database's `client_id` belongs to someone else there) asks who is signed
 * in again, and only when it is still the copy's owner deletes the database and starts a new one.
 * While a sign-out runs (F21, `lib/auth/sign-out.ts`) nothing opens and nothing syncs.
 * Offline, the remembered copy stays on screen, read-only, and `/api/auth/me` is asked again on the next wake-up
 * (focus, the tab showing, the connection back), and with backoff while the server can't be reached; the indicator
 * shows the offline line meanwhile.
 *
 * A copy that can't be opened, or that is upgraded or deleted under this tab (#580), is reported by
 * `useLocalCopyProblem`; `LocalCopyGate` shows it in place of the pages. An upgrade also reloads the page.
 */
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from 'react';
import { ApiRequestError } from '../api/error';
import { forgetOthers, noteDiscarded, tellDiscarded } from '../auth/forget-others';
import { checkSession } from '../auth/session-gate';
import { isSignOutPending, onSignedOutElsewhere } from '../auth/sign-out-state';
import { clearKeptForms } from '../kept-forms';
import { countUnsentChanges, deleteLocalDatabase } from '../local-db';
import type { LocalDatabaseLoss } from '../local-db/watch';
import { forgetQuick } from '../markdown/quick';
import { safeReportError } from '../report-error';
import { clearAppPages } from '../settings/return';
import { StoreProvider } from '../store/hooks';
import { Store } from '../store/store';
import { toast } from '../toast';
import { backoffDelay } from './backoff';
import { type ConnectionGuard, connectionGuard } from './connection-guard';
import type { SyncEngine } from './engine';
import { browserEnvironment, type SyncEnvironment } from './environment';
import { rememberLastWorkspace, signInMark } from './identity-hint';
import {
  clearIdentityHint,
  clearIdentityHints,
  discardConflictedCopy,
  hasLocalDatabase,
  isIdentityHintKey,
  type OpenedSync,
  openWorkspaceSync,
  readIdentityHint,
  type StartOptions,
  type SyncIdentity,
  writeIdentityHint,
} from './start';
import type { SyncStatus } from './status';
import { askToKeepForms, reloadForNewerCopy } from './upgrade';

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

/**
 * Why there is no local copy to show (#580): it can't be opened (`unavailable`), another tab deleted it (`deleted`),
 * or a newer build upgraded it (`updated`).
 */
export type LocalCopyProblem = 'unavailable' | 'deleted' | 'updated';

type LocalCopyState = {
  problem: LocalCopyProblem | null;
  /** Opens the copy again. */
  retry: () => void;
};

const LocalCopyContext = createContext<LocalCopyState>({ problem: null, retry: () => {} });

export function useLocalCopyProblem(): LocalCopyState {
  return useContext(LocalCopyContext);
}

/** `GET /api/auth/me` failed without saying who is signed in: the indicator shows the offline line. */
const UnreachableContext = createContext(false);

/** `GET /api/auth/me` answered, and the person is not in the workspace of the address. */
const NoAccessContext = createContext(false);

/** Whether the session has answered and there is nothing of this workspace for the person, now or later (#689). */
export function useNoWorkspaceAccess(): boolean {
  return useContext(NoAccessContext);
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

const serverUnreachable = { subscribe: subscribeToConnection, get: () => readOnlyOffline };

/**
 * The sync status for the indicator and pages (#168): `idle`, `syncing`, `offline` (with the pending count) or
 * `error`. Without an engine (the copy is read-only until `/api/auth/me` confirms the person, or there is no copy) it
 * follows only the browser's connection: `offline` or `idle`, nothing pending, and `offline` also while the server
 * can't be reached.
 */
export function useSyncStatus(): SyncStatus {
  const source = useStatusSource(useSyncEngine());
  return useSyncExternalStore(source.subscribe, source.get, () => readOnlyOnline);
}

/** Where the status comes from: the engine, or the browser's connection while there is none. */
function useStatusSource(engine: SyncEngine | null) {
  const unreachable = useContext(UnreachableContext);
  return useMemo(
    () =>
      engine
        ? { subscribe: (listener: () => void) => engine.subscribeStatus(listener), get: () => engine.getStatus() }
        : unreachable
          ? serverUnreachable
          : noEngine,
    [engine, unreachable],
  );
}

/**
 * Whether the person can change things now: there is a running engine (the session is confirmed and the copy
 * loaded) and sync hasn't stopped (a `401`, a client bug, an upgrade). Offline counts as editable: offline mutations
 * queue. Pages disable their edit controls while this is `false`.
 */
export function useCanEdit(): boolean {
  const engine = useSyncEngine();
  const source = useStatusSource(engine);
  // Only whether sync has stopped, not the whole status: a row of a long list is not drawn again for each push and pull.
  const running = useSyncExternalStore(
    source.subscribe,
    () => source.get().stopped === null,
    () => true,
  );
  return engine !== null && running;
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

/** A confirmed person, with every workspace they are in (#716): what this browser keeps of those stays. */
type Identified = SyncIdentity & { workspaceIds?: readonly string[] };

/** Who `GET /api/auth/me` says is signed in, in this workspace; `null` when they are not in it. */
export async function whoIsSignedIn(slug: string): Promise<Identified | null> {
  const me = await checkSession();
  const found = me.workspaces.find((workspace) => workspace.slug === slug);
  if (!found) return null;
  return { userId: me.user.id, workspaceId: found.id, workspaceIds: me.workspaces.map(({ id }) => id) };
}

type Props = {
  /** The workspace slug of the address. */
  workspace: string;
  children: ReactNode;
  /** For tests. */
  identify?: (slug: string) => Promise<Identified | null>;
  /** For tests: opens a local copy without sending anything. */
  open?: (identity: SyncIdentity, store: Store, options?: StartOptions) => Promise<OpenedSync>;
  /** For tests: when to ask `/api/auth/me` again after it failed. Defaults to this tab's wake-ups. */
  environment?: SyncEnvironment;
  /** For tests: a full page load, to the start page after the person was removed from the workspace. */
  navigate?: (path: string) => void;
  /** For tests: the one reload after a newer build upgraded the local database. */
  reload?: () => void;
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
  reload = reloadForNewerCopy,
}: Props) {
  // The store of the first local copy of an attempt; any later one (another person, or the copy hidden) gets a fresh
  // store. A new attempt (`retry`) runs the whole effect again.
  const [attempt, setAttempt] = useState(() => ({ store: new Store() }));
  const [session, setSession] = useState<Session>({ store: attempt.store, engine: null, identity: null });
  const [problem, setProblem] = useState<LocalCopyProblem | null>(null);
  const [unreachable, setUnreachable] = useState(false);
  const [noAccess, setNoAccess] = useState(false);
  const retry = useCallback(() => {
    const store = new Store();
    setSession({ store, engine: null, identity: null });
    setNoAccess(false);
    setAttempt({ store });
  }, []);
  const localCopy = useMemo(() => ({ problem, retry }), [problem, retry]);

  useEffect(() => {
    // No IndexedDB (a browser that blocks it): nothing to sync into.
    if (typeof indexedDB === 'undefined') {
      setProblem('unavailable');
      return;
    }
    const initialStore = attempt.store;
    const tab = environment ?? browserEnvironment();
    let disposed = false;
    /** `/api/auth/me` has answered: the hint no longer opens anything. */
    let settled = false;
    let asking = false;
    /** The copy a push's `409` condemned, until the session is checked again and it is deleted. */
    let conflicted: { key: string; clientId: string } | null = null;
    /** Opening the copy failed: the next wake-up tries again. */
    let failed = false;
    /** The database was upgraded or deleted under this tab: nothing opens in this page again. */
    let lost: LocalDatabaseLoss | null = null;
    /** Whose copy was deleted under this tab: a change of the hint that comes after it still says why. */
    let lostKey: string | null = null;
    let reloaded = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    /** The local copy read into `store`: the remembered person's (read-only) or the confirmed person's (syncing). */
    let current: { key: string; store: Store; opened: Promise<OpenedSync | null> } | null = null;
    /** `initialStore` has held a copy's rows: nobody else's copy goes into it. */
    let initialUsed = false;
    /** The store of the last copy that started syncing. */
    let startedStore: Store | null = null;
    /** Another tab confirmed someone else: an answer still on its way is not acted on. */
    let superseded = false;

    // Another tab signed out: an answer still on its way opens nothing. Its pending mark may be gone by then.
    let signedOutElsewhere = false;
    const stopListening = onSignedOutElsewhere(() => {
      signedOutElsewhere = true;
      // Also what a load just before this kept: a sign-out leaves no form behind.
      clearKeptForms();
      clearAppPages();
    });
    const signingOut = () => signedOutElsewhere || isSignOutPending();

    const hintNames = (key: string) => {
      const hint = readIdentityHint(workspace);
      return hint !== null && keyOf(hint) === key;
    };

    const openCopy = (identity: SyncIdentity, store: Store, onShown?: () => void) => {
      // A `401` from a push or pull: sync stopped, the copy and its queue stay on disk, unseen; the API client sends
      // the person to sign-in. Signed in again as the same person, the next provider pushes the queue (#84 decides
      // what sign-out deletes).
      const onUnauthorized = () => {
        if (disposed || current?.store !== store) return;
        clearIdentityHints();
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
      const onCopyLost = (loss: LocalDatabaseLoss) => {
        if (disposed || current?.store !== store) return;
        // Deleted because someone else is confirmed now (`forgetOthers` forgets the hint first), here or in another
        // tab: nothing to tell them, and their own copy opens.
        if (loss === 'deleted' && !signingOut() && !hintNames(current.key)) {
          if (startedStore === store) leave();
          else void hide();
          return;
        }
        lost = loss;
        if (loss === 'deleted') lostKey = current.key;
        settled = true;
        void hide();
        // A sign-out in another tab: the copy goes without a word, and `SessionGate` takes this tab to sign-in.
        if (signingOut()) return;
        setProblem(loss === 'upgraded' ? 'updated' : 'deleted');
        loadNewerCode();
      };
      const named = hintNames(keyOf(identity));
      const opened = open(identity, store, { onUnauthorized, onRemoved, onConflict, onCopyLost, onShown })
        .then((copy) => {
          if (disposed) {
            copy.stop();
            return null;
          }
          failed = false;
          if (!lost) setProblem(null);
          return copy;
        })
        .catch((error: unknown) => {
          // Forgotten while it opened (someone else is confirmed, or a sign-out): deleted under the read, no failure.
          if (named && !hintNames(keyOf(identity))) return null;
          safeReportError(error);
          if (!disposed && current?.store === store) cannotOpen();
          return null;
        });
      current = { key: keyOf(identity), store, opened };
      if (store === initialStore) initialUsed = true;
      return opened;
    };

    const start = (copy: OpenedSync, store: Store) => {
      startedStore = store;
      copy.start();
    };

    /** This page's copy and memory are another person's now: they go, and the page loads again. */
    const leave = () => {
      superseded = true;
      settled = true;
      // Kept for this person only: a check that names someone else clears it before anything shows.
      askToKeepForms();
      void hide().then(() => {
        if (!disposed) navigate(window.location.pathname + window.location.search);
      });
    };

    /** After an upgrade, once. Offline there is no newer code to load; the `online` wake-up tries again. */
    const loadNewerCode = () => {
      if (reloaded || lost !== 'upgraded' || !tab.isOnline()) return;
      reloaded = true;
      askToKeepForms();
      reload();
    };

    const cannotOpen = () => {
      failed = true;
      setProblem('unavailable');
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
        noteDiscarded(
          // A count that fails must not keep the data on disk.
          await countUnsentChanges(
            (database) => database.userId === identity.userId && database.workspaceId === identity.workspaceId,
          ).catch(() => 0),
        );
        await deleteLocalDatabase(identity.userId, identity.workspaceId);
      } catch (error) {
        safeReportError(error);
        return;
      }
      clearIdentityHint(workspace);
      // Hashes of texts that may be this workspace's. They are only a cache.
      forgetQuick();
      // A full page load drops what the workspace had in memory; the start page decides where the person goes (their
      // other workspace, or none).
      if (!disposed) navigate('/');
    };

    const confirm = async ({ userId, workspaceId, workspaceIds = [workspaceId] }: Identified) => {
      const identity: SyncIdentity = { userId, workspaceId };
      if (signingOut() || lost) return;
      // Taken before the waits below: a sign-in during them makes this identity old.
      const mark = signInMark();
      writeIdentityHint(workspace, identity);
      rememberLastWorkspace(identity);
      // False with storage blocked, where no other tab can say anything here either.
      const written = hintNames(keyOf(identity));
      const remembered = current;
      const reused = remembered?.key === keyOf(identity) ? await remembered.opened : null;
      if (disposed || lost) return;
      // Anyone else's copy closes before it is deleted, and before anything of this person shows.
      if (!reused) await hide();
      if (disposed || signingOut()) return;
      // Another tab confirmed someone else, or someone signed in, while this waited: nothing of theirs is deleted.
      const overtaken = () => signInMark() !== mark || (written && !hintNames(keyOf(identity)));
      if (overtaken()) return leave();
      await forgetOthers({ userId, workspaceIds }, overtaken).catch(safeReportError);
      if (disposed || lost || signingOut()) return;
      if (overtaken()) return leave();
      tellDiscarded();
      if (remembered && reused) {
        // Closed meanwhile: another tab says someone else is here now.
        if (current !== remembered) return;
        start(reused, remembered.store);
        setSession({ store: remembered.store, engine: reused.engine, identity });
        return;
      }
      const store = initialUsed ? new Store() : initialStore;
      const copy = await openCopy(identity, store);
      if (!copy || disposed || lost) return;
      start(copy, store);
      setSession({ store, engine: copy.engine, identity });
    };

    /** `409` (spec, Request errors): the database goes, queue included, and one with a new `client_id` starts. */
    const startOver = async (identity: SyncIdentity, clientId: string) => {
      await hide();
      // A sign-out deletes every database: none may be made after it. And a copy lost meanwhile (another tab got the
      // same `409` first and deleted it) opens nothing in this page again. Asked again after each wait.
      if (disposed || lost || signingOut()) return;
      try {
        if (await discardConflictedCopy(identity, clientId)) {
          toast('Changes not yet saved on this device were removed.', { kind: 'rollback' });
        }
      } catch (error) {
        safeReportError(error);
        return;
      }
      if (disposed || lost || signingOut()) return;
      const store = new Store();
      const copy = await openCopy(identity, store);
      if (!copy || disposed || lost || signingOut()) return;
      start(copy, store);
      setSession({ store, engine: copy.engine, identity });
    };

    // A sign-out is deleting everything: nothing opens, nothing syncs, nothing is remembered again.
    if (signingOut()) return;

    const hint = readIdentityHint(workspace);
    // The local copy of the person signed in last time, if this browser has it: read-only, no network needed.
    if (hint) {
      hasLocalDatabase(hint)
        .then((exists) => {
          if (!exists || settled || disposed) return;
          // Read-only until `/api/auth/me` confirms the person; their identity is known meanwhile.
          const identified = () => {
            if (!disposed && current?.key === keyOf(hint)) {
              setSession((now) => (now.identity ? now : { ...now, identity: hint }));
            }
          };
          // As soon as the copy can be drawn from, and again once it is whole.
          void openCopy(hint, initialStore, identified).then((copy) => {
            if (copy) identified();
          });
        })
        .catch((error: unknown) => {
          safeReportError(error);
          if (!disposed && !settled) cannotOpen();
        });
    }

    /** Nothing to show of this person any more: no problem to report about their copy either. */
    const nothingToShow = () => {
      failed = false;
      setProblem(null);
      return hide();
    };

    /** Asks again after a backoff: a server that comes back sends no wake-up. A hidden tab waits for its own. */
    const askLater = (error: unknown) => {
      clearTimeout(retryTimer);
      const after = error instanceof ApiRequestError ? (error.retryAfterSeconds ?? 0) * 1000 : 0;
      retryTimer = setTimeout(
        () => {
          if (tab.isVisible() && tab.isOnline()) ask();
        },
        backoffDelay(++failures, Math.random, after),
      );
    };

    const ask = () => {
      if (settled || asking || disposed || signingOut()) return;
      asking = true;
      identify(workspace)
        .then((identity) => {
          if (disposed || superseded) return;
          settled = true;
          setUnreachable(false);
          // Signed in, but not to this workspace: show nothing of it.
          if (!identity) {
            setNoAccess(true);
            return nothingToShow();
          }
          const condemned = conflicted;
          if (!condemned) return confirm(identity);
          // Someone else: nothing of it shows. What becomes of the copy is decision 57's.
          if (condemned.key !== keyOf(identity)) return nothingToShow();
          conflicted = null;
          return startOver(identity, condemned.clientId);
        })
        .catch((error: unknown) => {
          if (disposed) return;
          // Past the answer it is opening the copy that failed, and that reports itself.
          if (settled) return safeReportError(error);
          if (error instanceof ApiRequestError && error.status === 401) {
            // Signed out: the API client sends the person to sign-in. The copy and its queue stay on disk, unseen.
            settled = true;
            clearIdentityHints();
            setUnreachable(false);
            return nothingToShow();
          }
          // Offline, or the API is unwell: the remembered copy stays, read-only; ask again on a wake-up or a backoff.
          if (!(error instanceof ApiRequestError)) safeReportError(error);
          setUnreachable(true);
          askLater(error);
        })
        .finally(() => {
          asking = false;
        });
    };
    const stopWaking = tab.onWake(() => {
      if (lost) loadNewerCode();
      else if (failed) retry();
      else ask();
    });
    // Another tab confirmed someone else or forgot who was here: this page's copy and memory are not theirs.
    const onStorage = (event: StorageEvent) => {
      // The deletion of a copy can reach this tab before the change of the hint that explains it.
      const key = current?.key ?? lostKey;
      if (!key || !isIdentityHintKey(event.key, workspace) || signingOut()) return;
      const now = readIdentityHint(workspace);
      if (now && keyOf(now) === key) return;
      leave();
    };
    window.addEventListener('storage', onStorage);
    ask();

    return () => {
      disposed = true;
      clearTimeout(retryTimer);
      stopWaking();
      stopListening();
      window.removeEventListener('storage', onStorage);
      void current?.opened.then((copy) => copy?.stop());
    };
  }, [workspace, identify, open, environment, navigate, reload, retry, attempt]);

  return (
    <StoreProvider store={session.store}>
      <SyncIdentityContext.Provider value={session.identity}>
        <SyncEngineContext.Provider value={session.engine}>
          <UnreachableContext.Provider value={unreachable}>
            <NoAccessContext.Provider value={noAccess}>
              <LocalCopyContext.Provider value={localCopy}>{children}</LocalCopyContext.Provider>
            </NoAccessContext.Provider>
          </UnreachableContext.Provider>
        </SyncEngineContext.Provider>
      </SyncIdentityContext.Provider>
    </StoreProvider>
  );
}
