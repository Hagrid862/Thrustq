/**
 * Starting sync for a signed-in person in a workspace (#167). `openWorkspaceSync` opens the local database and reads
 * it into the store (the first paint shows the local copy, without waiting for the network) and sends nothing.
 * `start()` then starts the loop, whose first round pushes what is pending and pulls: only once `GET /api/auth/me` has
 * confirmed that this person is the one signed in. Framework-free; `SyncProvider` calls it at app start.
 */
import {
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
import type { SyncIdentity } from './identity-hint';
import { sharePulls } from './pull-channel';
import { shareQueue } from './queue-channel';
import { showRollbackNotices } from './rollbacks';
import { needsReload } from './status';
import { syncSenders } from './transport';
import { askForUnsavedText, askToKeepForms, clearUpgradeReload, reloadForUpgrade } from './upgrade';

export {
  clearIdentityHint,
  clearIdentityHints,
  isIdentityHintKey,
  readIdentityHint,
  type SyncIdentity,
  writeIdentityHint,
} from './identity-hint';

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
  /** The store can be drawn from: comments, Activity and old IDs may still be on their way (`Store.partial`). */
  onShown?: () => void;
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
  const { onPull, onUpgradeRequired, onCopyLost, onShown, ...engineOptions } = options;
  let stopSharing = () => {};
  // Listening before the copy is read, so no pull of another tab falls between the two.
  const pulls = sharePulls(db);
  // Before the engine subscribes to the database: Dexie calls the later subscribers first, and this one ends the chain.
  const copyTaken = watchLocalDatabase(db, (loss) => {
    stopSharing();
    pulls.close();
    // Before the engine closes. Not after a delete: nothing of the person may be written then.
    if (loss === 'upgraded') askForUnsavedText();
    engine.close();
    onCopyLost?.(loss);
  });
  const engine: SyncEngine = new SyncEngine({
    ...syncSenders(identity.userId),
    // One rollback toast per issue and batch, announced by the toast viewport's live region.
    onRollback: showRollbackNotices,
    onCopyTaken: copyTaken,
    pulls,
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
  // Sync stopped until a reload (#671), and the person is told to make one. An open form is kept right away, and again
  // as the page goes, which is also when a field hands its text over: until then `Esc` still throws an edit away. An
  // upgrade asks for both itself, before its own reload. A refused change (#678) stops sync too, and a reload is one of
  // the things a person does then; once they discard it, sync goes on and nothing is kept any more.
  let keeping = false;
  const keepUnsaved = () => askForUnsavedText();
  const stopKeeping = () => {
    if (keeping) window.removeEventListener('pagehide', keepUnsaved);
    keeping = false;
  };
  const unwatchStop = engine.subscribeStatus(() => {
    const { stopped } = engine.getStatus();
    if (typeof window === 'undefined') return;
    if (stopped === null) return stopKeeping();
    if (keeping || !(needsReload(stopped) || stopped === 'refused')) return;
    keeping = true;
    if (stopped !== 'upgrade_required') askToKeepForms();
    window.addEventListener('pagehide', keepUnsaved);
  });
  const forgetUnsaved = () => {
    unwatchStop();
    stopKeeping();
  };
  try {
    await engine.load(onShown);
  } catch (error) {
    stopSharing();
    pulls.close();
    engine.close();
    db.close();
    throw error;
  }
  return {
    engine,
    start: () => engine.start(),
    stop() {
      forgetUnsaved();
      stopSharing();
      pulls.close();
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
