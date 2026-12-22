/**
 * Starting sync for a signed-in person in a workspace (#167). `openWorkspaceSync` opens the local database and reads
 * it into the store (the first paint shows the local copy, without waiting for the network) and sends nothing.
 * `start()` then starts the loop, whose first round pushes what is pending and pulls: only once `GET /api/auth/me` has
 * confirmed that this person is the one signed in. Framework-free; `SyncProvider` calls it at app start.
 */
import {
  deleteAllLocalDatabases,
  deleteLocalDatabase,
  getSyncState,
  listLocalDatabases,
  localDatabaseName,
  openLocalDatabase,
} from '../local-db';
import { type LocalDatabaseLoss, watchLocalDatabase } from '../local-db/watch';
import { dropOtherPages } from '../offline/register';
import type { Store } from '../store/store';
import { SyncEngine, type SyncEngineOptions } from './engine';
import { shareQueue } from './queue-channel';
import { showRollbackNotices } from './rollbacks';
import { sendPull, sendPush } from './transport';
import { askForUnsavedText, clearUpgradeReload, reloadForUpgrade } from './upgrade';

export type SyncIdentity = { userId: string; workspaceId: string };

/** A local copy read into a store. Nothing goes to the network until `start()`. */
export type OpenedSync = {
  engine: SyncEngine;
  /** Starts pushing and pulling. Call it only for the person `/api/auth/me` confirmed. */
  start(): void;
  /** Stops the loop and closes the local database. */
  stop(): void;
};

/** Extra engine options: other senders in tests, the outcome callbacks, `onUnauthorized`. */
export type StartOptions = Partial<Omit<SyncEngineOptions, 'db' | 'store' | 'userId' | 'workspaceId'>> & {
  /** The local database was upgraded or deleted under this tab (#580). The engine and the database are closed. */
  onCopyLost?: (loss: LocalDatabaseLoss) => void;
};

/** Opens the person's local database and reads it into `store`. Sends no request. */
export async function openWorkspaceSync(
  identity: SyncIdentity,
  store: Store,
  options: StartOptions = {},
): Promise<OpenedSync> {
  const { db, status } = await openLocalDatabase(identity.userId, identity.workspaceId);
  // The database is this build's now: a page kept by an earlier one must not open it (without a connection).
  if (status === 'schema_reset') await dropOtherPages();
  const { onPull, onUpgradeRequired, onCopyLost, ...engineOptions } = options;
  let stopSharing = () => {};
  // Before the engine subscribes to the database: Dexie calls the later subscribers first, and this one ends the chain.
  const copyTaken = watchLocalDatabase(db, (loss) => {
    stopSharing();
    // Before the engine closes. Not after a delete: nothing of the person may be written then.
    if (loss === 'upgraded') askForUnsavedText();
    engine.close();
    onCopyLost?.(loss);
  });
  const engine: SyncEngine = new SyncEngine({
    send: sendPush,
    sendPull,
    // One rollback toast per issue and batch, announced by the toast viewport's live region.
    onRollback: showRollbackNotices,
    onCopyTaken: copyTaken,
    ...engineOptions,
    db,
    store,
    ...identity,
    onPull: (outcome) => {
      // The server speaks our version again: a later upgrade may reload once more.
      if (outcome.status === 'pulled') clearUpgradeReload();
      onPull?.(outcome);
    },
    onUpgradeRequired:
      onUpgradeRequired ??
      ((version) => {
        // The reload would drop what is still in a field or a form.
        askForUnsavedText();
        reloadForUpgrade(version);
      }),
  });
  stopSharing = shareQueue(db, () => void engine.refreshQueue());
  try {
    await engine.load();
  } catch (error) {
    stopSharing();
    engine.close();
    db.close();
    throw error;
  }
  return {
    engine,
    start: () => engine.start(),
    stop() {
      stopSharing();
      engine.close();
      db.close();
    },
  };
}

/** `openWorkspaceSync`, then `start()`: for a person already confirmed. */
export async function startWorkspaceSync(
  identity: SyncIdentity,
  store: Store,
  options: StartOptions = {},
): Promise<OpenedSync> {
  const opened = await openWorkspaceSync(identity, store, options);
  opened.start();
  return opened;
}

/**
 * Someone else signed in where `previous` was signed in last time: delete every local database but the new person's,
 * queue included, before showing anything of theirs (sync-protocol.md, `401` in Request errors; decision 17). Close the
 * previous person's database first.
 */
export async function forgetOtherPeople(identity: SyncIdentity): Promise<void> {
  await deleteAllLocalDatabases((database) => database.userId === identity.userId);
}

/**
 * Deletes a person's database after a push's `409`, unless another tab already did and made a new one: that one has
 * another `client_id` and stays. Returns whether it deleted.
 */
export async function discardConflictedCopy(identity: SyncIdentity, clientId: string): Promise<boolean> {
  const { db } = await openLocalDatabase(identity.userId, identity.workspaceId);
  let current: string;
  try {
    ({ clientId: current } = await getSyncState(db));
  } finally {
    db.close();
  }
  if (current !== clientId) return false;
  await deleteLocalDatabase(identity.userId, identity.workspaceId);
  return true;
}

/** Whether this browser holds a local database of this person and workspace: a copy to open without the network. */
export async function hasLocalDatabase(identity: SyncIdentity): Promise<boolean> {
  const name = localDatabaseName(identity.userId, identity.workspaceId);
  return (await listLocalDatabases()).some((database) => database.name === name);
}

const HINT_PREFIX = 'thrustq:workspace:';

/**
 * Who was signed in to the workspace at this address last time, so the local copy opens before `GET /api/auth/me`
 * answers (or offline). Only a hint: the answer of `/api/auth/me` wins.
 */
export function readIdentityHint(slug: string): SyncIdentity | null {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(HINT_PREFIX + slug) ?? 'null');
    if (value === null || typeof value !== 'object') return null;
    const { userId, workspaceId } = value as Record<string, unknown>;
    return typeof userId === 'string' && typeof workspaceId === 'string' ? { userId, workspaceId } : null;
  } catch {
    return null;
  }
}

export function writeIdentityHint(slug: string, identity: SyncIdentity): void {
  try {
    localStorage.setItem(HINT_PREFIX + slug, JSON.stringify(identity));
  } catch {
    // Storage blocked: the next start waits for `/api/auth/me`.
  }
}

/** Forgets every remembered person (sign-out): a hint names a person and workspace, and nothing may outlive the copy. */
export function clearIdentityHints(): void {
  try {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith(HINT_PREFIX)) localStorage.removeItem(key);
    }
  } catch {
    // Storage blocked: there is no hint to forget.
  }
}

/** Forgets the person remembered for one workspace address (removed from the workspace). */
export function clearIdentityHint(slug: string): void {
  try {
    localStorage.removeItem(HINT_PREFIX + slug);
  } catch {
    // Storage blocked: there is no hint to forget.
  }
}
