/**
 * Starting sync for a signed-in person in a workspace (#167): open the local database, read it into the store (the
 * first paint shows the local copy, without waiting for the network), then start the loop, whose first round pushes
 * what is pending and pulls. Framework-free; `SyncProvider` calls it at app start.
 */
import { listLocalDatabases, localDatabaseName, openLocalDatabase } from '../local-db';
import type { Store } from '../store/store';
import { SyncEngine, type SyncEngineOptions } from './engine';
import { sendPull, sendPush } from './transport';
import { clearUpgradeReload, reloadForUpgrade } from './upgrade';

export type SyncIdentity = { userId: string; workspaceId: string };

export type RunningSync = {
  engine: SyncEngine;
  /** Stops the loop and closes the local database. */
  stop(): void;
};

/** Extra engine options: other senders in tests, and the outcome callbacks of #168. */
export type StartOptions = Partial<Omit<SyncEngineOptions, 'db' | 'store' | 'userId' | 'workspaceId'>>;

export async function startWorkspaceSync(
  identity: SyncIdentity,
  store: Store,
  options: StartOptions = {},
): Promise<RunningSync> {
  const { db } = await openLocalDatabase(identity.userId, identity.workspaceId);
  const { onPull, onUpgradeRequired } = options;
  const engine = new SyncEngine({
    send: sendPush,
    sendPull,
    ...options,
    db,
    store,
    ...identity,
    onPull: (outcome) => {
      // The server speaks our version again: a later upgrade may reload once more.
      if (outcome.status === 'pulled') clearUpgradeReload();
      onPull?.(outcome);
    },
    onUpgradeRequired: onUpgradeRequired ?? ((version) => reloadForUpgrade(version)),
  });
  try {
    await engine.load();
  } catch (error) {
    engine.close();
    db.close();
    throw error;
  }
  engine.start();
  return {
    engine,
    stop() {
      engine.close();
      db.close();
    },
  };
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
