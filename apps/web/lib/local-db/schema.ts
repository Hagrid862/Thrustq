/**
 * The local database (sync-protocol.md, Client obligations): one IndexedDB database per person and workspace, through
 * Dexie. It holds the confirmed copy (one table per synced entity, rows exactly as the wire sends them), the queue and
 * the sync state. Plain TypeScript, no React: the sync engine (#166–#168) and the in-memory indexes (#165) build on it.
 */
import type { MutationEnvelope, SyncEntity, SyncRow } from '@thrustq/shared';
import type { Dexie, EntityTable, Table } from 'dexie';

/**
 * The local schema version. Bump it with every new synced entity or column, and with every change to the tables
 * below: opening a database of another version drops the confirmed copy and asks for a full download, keeping only
 * the queue and the `client_id` (ADR 0002, Schema migrations and client versions).
 *
 * The `queue`, `meta` and `drafts` tables must keep their primary keys across versions, so an upgrade can keep them in
 * place: the queue and the drafts hold what the person wrote, which a schema change must not take.
 */
export const LOCAL_SCHEMA_VERSION = 33;

/** Every Thrustq database name starts with it, so a full delete finds all of them. */
export const LOCAL_DATABASE_PREFIX = 'thrustq';

/**
 * Indexes per synced table. Only what a purge, a cascading issue delete and a reset need: the in-memory indexes of
 * #165 serve every other read, so each extra IndexedDB index would only slow down writes.
 */
export const ENTITY_INDEXES = {
  workspace: [],
  user: [],
  workspace_member: [],
  label: [],
  team: [],
  team_member: ['team_id'],
  team_status: ['team_id'],
  cycle: ['team_id'],
  project: [],
  project_member: ['project_id'],
  milestone: ['project_id'],
  project_update: ['project_id'],
  initiative: [],
  initiative_project: ['project_id'],
  initiative_update: [],
  project_update_comment: ['project_id'],
  project_update_reaction: ['project_id'],
  issue: ['project_id'],
  issue_alias: ['issue_id', 'project_id'],
  issue_label: ['issue_id'],
  issue_relation: ['issue_id', 'related_issue_id'],
  comment: ['issue_id'],
  reaction: ['issue_id'],
  activity_event: ['issue_id'],
  activity_event_ref: ['activity_event_id', 'project_id'],
  assignment_marker: ['issue_id'],
  saved_view: ['shared_with_team_id', 'project_id'],
  dashboard: ['shared_with_team_id'],
  // Also the initiative and document ones (#810), which the client keeps here: `asNotificationChanges`.
  notification: ['issue_id', 'document_id'],
  page_notification: [],
  page_subscription: ['document_id'],
  issue_subscription: ['issue_id'],
  issue_reminder: ['issue_id'],
  notification_preference: [],
  group_collapse: [],
  favorite: [],
  issue_git_link: ['issue_id'],
  issue_github: ['issue_id'],
  git_settings: [],
  issue_template: ['team_id', 'project_id'],
  document: ['team_id', 'project_id'],
  document_comment: ['document_id'],
  document_template: ['team_id'],
} as const satisfies { [E in SyncEntity]: readonly (keyof SyncRow<E> & string)[] };

/** The synced tables, in snapshot order. */
export const ENTITY_TABLES = Object.keys(ENTITY_INDEXES) as SyncEntity[];

/** Where a queue entry stands. `applied` entries are not sent again and leave with the next pull (spec, The queue). */
export type QueueEntryState = 'pending' | 'applied';

/** A mutation on its way into the queue: what is sent, and what only this device needs to know about it. */
export type QueuedMutation = MutationEnvelope & {
  /**
   * For a description save: the text it was typed on top of, or `null` for "Use mine", which no field typed. It tells
   * a save that continues a refused one from one made without seeing it, which must not replace its text in the draft
   * (`foldSave`). Never sent.
   */
  over?: string | null;
};

/** One queued mutation. `seq` orders the queue: the order the person made the mutations in. */
export type QueueEntry = QueuedMutation & {
  seq: number;
  state: QueueEntryState;
  /** The `applied` result (e.g. the issue `number`), once known. */
  result: Record<string, unknown> | null;
  /** `error` results in a row for this mutation. Five drop it (spec, push results). */
  error_count: number;
  /**
   * The result mark when the `applied` result was stored. A pull sent after that removes the entry: see
   * `getResultMark`.
   */
  applied_mark: number | null;
  /**
   * The server answered a push of this entry alone with a `400` about it (#678). Sync stops at it until the person
   * discards it, or a later push of it gets a result. Not indexed: no schema version of its own.
   */
  refused?: true;
};

/**
 * A description the person wrote that the server did not take, kept on this device until they choose what happens to
 * it (ADR 0002, Conflicts): one per issue, and one per document for its text (#710). Not synced, never sent by itself:
 * "Use mine" queues it as a new `issue.set_description` or `document.set_content`. It lives in this database, so sign-out and removal from the workspace delete it with the
 * rest.
 */
export type DescriptionDraft = {
  /** The issue's id; a document's when `kind` says so. The table's key, which stays across schema versions. */
  issue_id: string;
  /** `document`: the text is a document's content. Absent: an issue's description. */
  kind?: 'document';
  text: string;
  /**
   * The texts `text` is made of, when saves that did not see each other (two tabs) are kept one after the other: a
   * later save replaces only the one it was typed on. Absent when `text` is one.
   */
  parts?: string[];
  /**
   * The lengths of earlier texts of this draft that the person typed on at the end of: each is still its beginning. It
   * tells a text typed further from one that only happens to be longer (`foldSave`).
   */
  grew_from?: number[];
  /** The `description_version` the text was written against. */
  base_version: number;
  /** The version the server had when it refused the save (`details.current_version`). */
  server_version: number | null;
  /**
   * `rejected`: the text is what the server refused, and saves still queued behind it fold into it. `edited`: the
   * person changed it since, and nothing replaces their text.
   */
  source: 'rejected' | 'edited';
  /** When the text last changed, as an ISO timestamp. */
  updated_at: string;
};

/** The sync state: one row under the key `'sync'`. */
export type SyncMeta = {
  key: 'sync';
  user_id: string;
  workspace_id: string;
  /** The client installation, a `uuid7`. Made once when the database is created, kept across resets. */
  client_id: string;
  /** The cursor of the last applied pull; `null` before the first and after a reset. */
  cursor: string | null;
  held_teams: string[];
  held_projects: string[];
  /** `LOCAL_SCHEMA_VERSION` of the code that wrote the confirmed copy. */
  schema_version: number;
  /** `SYNC_PROTOCOL_VERSION` of the code that downloaded the confirmed copy. */
  protocol_version: number;
  /** Counts stored `applied` results; see `getResultMark`. */
  result_mark: number;
  /** Set after a failed push, gone after one that got through. Not indexed: no schema version of its own. */
  push_hold?: PushHold;
};

/**
 * Nothing is pushed before `until` (sync-protocol.md, Retries). It is in the database so that every tab, and a
 * reloaded page, keeps to it. Times are milliseconds since the epoch.
 */
export type PushHold = {
  /** When it was written: one from the future (the clock was set back since) doesn't count. */
  at: number;
  until: number;
  /** Failed pushes in a row: the backoff's attempt. */
  failures: number;
  /**
   * The end of the wait that coming back online doesn't cut short: the server's `Retry-After`, or the backoff after an
   * `error` result. `0` when there was none.
   */
  firm_until: number;
};

type EntityTables = { [E in SyncEntity]: Table<SyncRow<E>, string> };

/** The Dexie database of one person and workspace. Open it with `openLocalDatabase`. */
export type LocalDatabase = Dexie &
  EntityTables & {
    queue: EntityTable<QueueEntry, 'seq'>;
    meta: Table<SyncMeta, 'sync'>;
    drafts: Table<DescriptionDraft, string>;
  };

/** The Dexie store definitions of `LOCAL_SCHEMA_VERSION`. */
export function storeDefinitions(): Record<string, string> {
  const stores: Record<string, string> = { queue: '++seq, &mutation_id', meta: 'key', drafts: 'issue_id' };
  for (const entity of ENTITY_TABLES) stores[entity] = ['id', ...ENTITY_INDEXES[entity]].join(', ');
  return stores;
}

/**
 * The database name of a person in a workspace. The person is part of it, so someone else signing in on the same
 * browser never opens the previous person's copy.
 */
export function localDatabaseName(userId: string, workspaceId: string): string {
  return `${LOCAL_DATABASE_PREFIX}:${userId}:${workspaceId}`;
}

const namePattern = new RegExp(`^${LOCAL_DATABASE_PREFIX}:([0-9a-f-]{36}):([0-9a-f-]{36})$`);

/** The person and workspace of a database name, or `null` when it isn't one `localDatabaseName` makes. */
export function parseLocalDatabaseName(name: string): { userId: string; workspaceId: string } | null {
  const match = namePattern.exec(name);
  if (!match?.[1] || !match[2]) return null;
  return { userId: match[1], workspaceId: match[2] };
}

/** Whether a database belongs to Thrustq, including names this version doesn't make. */
export function isLocalDatabaseName(name: string): boolean {
  return name === LOCAL_DATABASE_PREFIX || name.startsWith(`${LOCAL_DATABASE_PREFIX}:`);
}
