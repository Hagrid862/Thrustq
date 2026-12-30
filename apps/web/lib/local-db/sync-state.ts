import { SYNC_PROTOCOL_VERSION } from '@thrustq/shared';
import { LOCAL_SCHEMA_VERSION, type LocalDatabase, type PushHold, type SyncMeta } from './schema';

/** What the next pull sends, besides `protocol_version` and `workspace_id`. */
export type SyncState = {
  clientId: string;
  /** `null`: the next pull is a full download. */
  cursor: string | null;
  held: { teams: string[]; projects: string[] };
};

/** The sync state row. It exists from the moment `openLocalDatabase` resolves. */
export async function readSyncMeta(db: LocalDatabase): Promise<SyncMeta> {
  const meta = await db.meta.get('sync');
  if (!meta) throw new Error(`The local database ${db.name} has no sync state`);
  return meta;
}

/** The cursor, the held sets and the `client_id`. */
export async function getSyncState(db: LocalDatabase): Promise<SyncState> {
  const meta = await readSyncMeta(db);
  return {
    clientId: meta.client_id,
    cursor: meta.cursor,
    held: { teams: [...meta.held_teams], projects: [...meta.held_projects] },
  };
}

/** Stores when the next push may be sent; `undefined`: at once. */
export async function writePushHold(db: LocalDatabase, hold: PushHold | undefined): Promise<void> {
  await db.transaction('rw', db.meta, async () => {
    const { push_hold, ...meta } = await readSyncMeta(db);
    if (hold === undefined && push_hold === undefined) return;
    await db.meta.put(hold === undefined ? meta : { ...meta, push_hold: hold });
  });
}

/** A fresh sync state: no cursor, nothing held, written by this code's versions. */
export function initialSyncMeta(userId: string, workspaceId: string, clientId: string): SyncMeta {
  return {
    key: 'sync',
    user_id: userId,
    workspace_id: workspaceId,
    client_id: clientId,
    cursor: null,
    held_teams: [],
    held_projects: [],
    schema_version: LOCAL_SCHEMA_VERSION,
    protocol_version: SYNC_PROTOCOL_VERSION,
    result_mark: 0,
  };
}
