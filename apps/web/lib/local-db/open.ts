import { SYNC_PROTOCOL_VERSION } from '@thrustq/shared';
import { Dexie } from 'dexie';
import {
  type DescriptionDraft,
  LOCAL_SCHEMA_VERSION,
  type LocalDatabase,
  localDatabaseName,
  type PushHold,
  type QueueEntry,
  storeDefinitions,
} from './schema';
import { initialSyncMeta, readSyncMeta } from './sync-state';
import { uuid7 } from './uuid7';

/**
 * How the database was found:
 * - `ready`: as this code left it.
 * - `created`: there was none.
 * - `schema_reset`: written by another local schema or protocol version. The confirmed copy was dropped; the queue and
 *   the `client_id` were kept.
 */
export type LocalDatabaseStatus = 'ready' | 'created' | 'schema_reset';

export type OpenedLocalDatabase = {
  db: LocalDatabase;
  status: LocalDatabaseStatus;
  /** No cursor: the next pull is a full download (`cursor: null`, empty `held`). */
  fullDownloadNeeded: boolean;
};

/** What survives a schema reset that IndexedDB can't do in place. */
type Rescued = { clientId: string | null; pushHold?: PushHold; queue: QueueEntry[]; drafts: DescriptionDraft[] };

function createDexie(name: string): LocalDatabase {
  const db = new Dexie(name) as LocalDatabase;
  db.version(LOCAL_SCHEMA_VERSION).stores(storeDefinitions());
  return db;
}

/** An open that fails because the database on disk has another version or shape than this code. */
function isSchemaError(error: unknown): boolean {
  return error instanceof Error && (error.name === 'VersionError' || error.name === 'UpgradeError');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** A queue entry written by another version, in this version's shape; `null` when it isn't one. */
function toQueueEntry(value: unknown): QueueEntry | null {
  if (!isRecord(value)) return null;
  const { seq, mutation_id, name, args } = value;
  if (typeof seq !== 'number' || typeof mutation_id !== 'string' || typeof name !== 'string' || !isRecord(args)) {
    return null;
  }
  const applied = value.state === 'applied';
  return {
    seq,
    mutation_id,
    name,
    args,
    ...((typeof value.over === 'string' || value.over === null) && { over: value.over }),
    state: applied ? 'applied' : 'pending',
    result: applied && isRecord(value.result) ? value.result : null,
    error_count: typeof value.error_count === 'number' ? value.error_count : 0,
    // A mark of another database doesn't compare with ours; the next pull covers the entry.
    applied_mark: applied ? 0 : null,
  };
}

/** A description draft written by another version, in this version's shape; `null` when it isn't one. */
function toDraft(value: unknown): DescriptionDraft | null {
  if (!isRecord(value)) return null;
  const { issue_id, kind, text, parts, grew_from, base_version, server_version, source, updated_at } = value;
  if (typeof issue_id !== 'string' || typeof text !== 'string' || typeof base_version !== 'number') return null;
  return {
    issue_id,
    // Without it "Use mine" would save a document's text as an issue's, which the server doesn't know: the text is lost.
    ...(kind === 'document' && { kind }),
    text,
    ...(Array.isArray(parts) && parts.every((part) => typeof part === 'string') && { parts }),
    ...(Array.isArray(grew_from) && grew_from.every((length) => typeof length === 'number') && { grew_from }),
    base_version,
    server_version: typeof server_version === 'number' ? server_version : null,
    source: source === 'edited' ? 'edited' : 'rejected',
    updated_at: typeof updated_at === 'string' ? updated_at : new Date(0).toISOString(),
  };
}

/** The retry time written by another version, in this version's shape; `undefined` when it isn't one. */
function toPushHold(value: unknown): PushHold | undefined {
  if (!isRecord(value)) return undefined;
  const { at, until, failures, firm_until } = value;
  if (typeof at !== 'number' || typeof until !== 'number' || typeof failures !== 'number') return undefined;
  return { at, until, failures, firm_until: typeof firm_until === 'number' ? firm_until : 0 };
}

/**
 * Reads the queue, the drafts, the retry time and the `client_id` of a database this code can't open (a newer version after a rollback, or a
 * changed primary key), then deletes the database. Opened without a schema, Dexie takes whatever is on disk.
 */
async function rescue(name: string): Promise<Rescued> {
  const old = new Dexie(name);
  const rescued: Rescued = { clientId: null, queue: [], drafts: [] };
  try {
    await old.open();
    const tableNames = new Set(old.tables.map((table) => table.name));
    if (tableNames.has('queue')) {
      const rows: unknown[] = await old.table('queue').toArray();
      rescued.queue = rows.flatMap((row) => toQueueEntry(row) ?? []);
    }
    if (tableNames.has('drafts')) {
      const rows: unknown[] = await old.table('drafts').toArray();
      rescued.drafts = rows.flatMap((row) => toDraft(row) ?? []);
    }
    if (tableNames.has('meta')) {
      const meta: unknown = await old.table('meta').get('sync');
      if (isRecord(meta)) {
        if (typeof meta.client_id === 'string') rescued.clientId = meta.client_id;
        rescued.pushHold = toPushHold(meta.push_hold);
      }
    }
  } finally {
    old.close();
  }
  await Dexie.delete(name);
  return rescued;
}

/**
 * Opens the local database of a person in a workspace, creating it on first use. A database of another local schema
 * or protocol version loses its confirmed copy and keeps its queue, its description drafts, its retry time and its
 * `client_id`, then reports that a full download is needed (ADR 0002). Flushing the queue before an update is the engine's business; nothing here needs the network.
 */
export async function openLocalDatabase(userId: string, workspaceId: string): Promise<OpenedLocalDatabase> {
  const name = localDatabaseName(userId, workspaceId);
  let db = createDexie(name);
  let rescued: Rescued | null = null;
  try {
    await db.open();
  } catch (error) {
    if (!isSchemaError(error)) throw error;
  }
  // Dexie 4 opens a newer database at its own version instead of failing; IndexedDB can't go back in place.
  if (!db.isOpen() || db.verno !== LOCAL_SCHEMA_VERSION) {
    db.close();
    rescued = await rescue(name);
    db = createDexie(name);
    await db.open();
  }

  const opened = db;
  const status = await opened
    .transaction('rw', opened.tables, async (): Promise<LocalDatabaseStatus> => {
      const meta = await db.meta.get('sync');
      if (!rescued && !meta) {
        await db.meta.put(initialSyncMeta(userId, workspaceId, uuid7()));
        return 'created';
      }
      if (meta && (meta.user_id !== userId || meta.workspace_id !== workspaceId)) {
        throw new Error(`The local database ${name} belongs to another person or workspace`);
      }
      if (
        !rescued &&
        meta?.schema_version === LOCAL_SCHEMA_VERSION &&
        meta.protocol_version === SYNC_PROTOCOL_VERSION
      ) {
        return 'ready';
      }
      // Rows of an in-place upgrade may have an older shape too: rewrite the queue in this version's.
      const queue = rescued?.queue ?? (await db.queue.toArray()).flatMap((row) => toQueueEntry(row) ?? []);
      const drafts = rescued?.drafts ?? (await db.drafts.toArray()).flatMap((row) => toDraft(row) ?? []);
      const clientId = rescued?.clientId ?? meta?.client_id ?? uuid7();
      await Promise.all(db.tables.map((table) => table.clear()));
      await db.queue.bulkPut(queue);
      await db.drafts.bulkPut(drafts);
      // An app update is no reason to push early: the retry time stays with the queue.
      const pushHold = rescued ? rescued.pushHold : toPushHold(meta?.push_hold);
      const fresh = initialSyncMeta(userId, workspaceId, clientId);
      await db.meta.put(pushHold ? { ...fresh, push_hold: pushHold } : fresh);
      return 'schema_reset';
    })
    .catch((error: unknown) => {
      opened.close();
      throw error;
    });

  const { cursor } = await readSyncMeta(db);
  return { db, status, fullDownloadNeeded: cursor === null };
}
