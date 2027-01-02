/**
 * Writes to the confirmed copy: rows exactly as the last pull left them. Only pulls and resets change it
 * (sync-protocol.md, What the client does with a pull).
 */
import { type PullResponse, SYNC_PROTOCOL_VERSION, type SyncChange, type SyncEntity } from '@thrustq/shared';
import { ENTITY_TABLES, LOCAL_SCHEMA_VERSION, type LocalDatabase, type SyncMeta } from './schema';
import { readSyncMeta, type SyncState } from './sync-state';

/** A `changes` pull response, as `parsePullResponse` returns it. */
export type PullChanges = Extract<PullResponse, { type: 'changes' }>;

export type ApplyPullOptions<T> = {
  /**
   * `getResultMark` read just before the pull was sent. `applied` queue entries whose result arrived by then are
   * removed: this pull contains their effect (spec, The queue).
   */
  resultMarkAtSend: number;
  /**
   * The cursor and held sets the pull was sent with. When the database no longer holds them, another pull was applied
   * meanwhile (two tabs without a shared lock, a late answer): the response is stale and nothing is written.
   */
  sentWith?: Pick<SyncState, 'cursor' | 'held'>;
  /**
   * Runs last, inside the same transaction, after the cursor is saved: the place for the dangling rule (#167, #168).
   * Await only operations on `db` in it, or the transaction commits early.
   */
  inTransaction?: (db: LocalDatabase) => Promise<T>;
};

export type ApplyPullResult<T> = {
  /** `true` when `sentWith` didn't match: nothing was written, `inTransaction` didn't run. */
  stale: boolean;
  /** `mutation_id`s of the `applied` entries the pull removed. */
  removedMutationIds: string[];
  /** What `inTransaction` returned. */
  result: T | undefined;
};

function tables(db: LocalDatabase) {
  return [...ENTITY_TABLES.map((entity) => db[entity]), db.queue, db.meta];
}

/**
 * Another build reset the copy for its own schema or protocol since this page opened it, without a `versionchange` this
 * tab could hear: a rolled-back build opens a newer database at that database's version number, so rolling forward
 * again changes nothing IndexedDB announces. Nothing may be written into the copy from here any more.
 */
export class CopyTakenError extends Error {
  constructor() {
    super('The local copy now belongs to another build');
    this.name = 'CopyTakenError';
  }
}

/** The sync state, inside a transaction about to write the confirmed copy: only the copy of this code's versions. */
async function readOwnMeta(db: LocalDatabase): Promise<SyncMeta> {
  const meta = await readSyncMeta(db);
  if (meta.schema_version !== LOCAL_SCHEMA_VERSION || meta.protocol_version !== SYNC_PROTOCOL_VERSION) {
    throw new CopyTakenError();
  }
  return meta;
}

/**
 * Deletes issues and every row under them: aliases, labels, comments, reactions, Activity with its refs, markers, the person's
 * notifications, reminders and subscriptions, and the relations that name them on either end (a relation is held only while
 * both of its issues are).
 */
async function deleteIssues(db: LocalDatabase, issueIds: string[]): Promise<void> {
  if (issueIds.length === 0) return;
  const eventIds = await db.activity_event.where('issue_id').anyOf(issueIds).primaryKeys();
  await db.activity_event_ref.where('activity_event_id').anyOf(eventIds).delete();
  await db.activity_event.bulkDelete(eventIds);
  await db.issue_alias.where('issue_id').anyOf(issueIds).delete();
  await db.issue_label.where('issue_id').anyOf(issueIds).delete();
  await db.issue_relation.where('issue_id').anyOf(issueIds).delete();
  await db.issue_relation.where('related_issue_id').anyOf(issueIds).delete();
  await db.comment.where('issue_id').anyOf(issueIds).delete();
  await db.reaction.where('issue_id').anyOf(issueIds).delete();
  await db.issue_git_link.where('issue_id').anyOf(issueIds).delete();
  await db.issue_github.where('issue_id').anyOf(issueIds).delete();
  await db.assignment_marker.where('issue_id').anyOf(issueIds).delete();
  await db.notification.where('issue_id').anyOf(issueIds).delete();
  await db.issue_subscription.where('issue_id').anyOf(issueIds).delete();
  await db.issue_reminder.where('issue_id').anyOf(issueIds).delete();
  await db.issue.bulkDelete(issueIds);
}

/** Deletes documents (#710) and their comments: what a lost team or project takes along. */
async function deleteDocuments(db: LocalDatabase, documentIds: string[]): Promise<void> {
  if (documentIds.length === 0) return;
  await db.document_comment.where('document_id').anyOf(documentIds).delete();
  await db.notification.where('document_id').anyOf(documentIds).delete();
  await db.page_subscription.where('document_id').anyOf(documentIds).delete();
  await db.document.bulkDelete(documentIds);
}

/** Step 1 of a pull: delete lost projects with everything in them and every reference to them, then lost teams. */
export async function purgeScopes(db: LocalDatabase, purge: PullChanges['purge']): Promise<void> {
  const { projects, teams } = purge;
  if (projects.length > 0) {
    await deleteIssues(db, await db.issue.where('project_id').anyOf(projects).primaryKeys());
    await db.project_member.where('project_id').anyOf(projects).delete();
    await db.milestone.where('project_id').anyOf(projects).delete();
    await db.project_update.where('project_id').anyOf(projects).delete();
    // The initiative stays, without the projects that are lost (#709).
    await db.initiative_project.where('project_id').anyOf(projects).delete();
    await db.project_update_comment.where('project_id').anyOf(projects).delete();
    await db.project_update_reaction.where('project_id').anyOf(projects).delete();
    await db.project.bulkDelete(projects);
    // References from issues the person still sees (spike finding 1).
    await db.activity_event_ref.where('project_id').anyOf(projects).delete();
    await db.issue_alias.where('project_id').anyOf(projects).delete();
    // A view shared with a team (#444) is delivered with its project too: a person who loses the project loses it. A
    // personal view of the project stays (F19).
    await db.saved_view
      .where('project_id')
      .anyOf(projects)
      .filter((view) => view.shared_with_team_id !== null)
      .delete();
    // A template that names a project is delivered with it (#703).
    await db.issue_template.where('project_id').anyOf(projects).delete();
    await deleteDocuments(db, await db.document.where('project_id').anyOf(projects).primaryKeys());
  }
  if (teams.length > 0) {
    await db.team_member.where('team_id').anyOf(teams).delete();
    await db.team_status.where('team_id').anyOf(teams).delete();
    await db.cycle.where('team_id').anyOf(teams).delete();
    // The views shared with the team, the person's own included: they are delivered with the team (#444).
    await db.saved_view.where('shared_with_team_id').anyOf(teams).delete();
    // Dashboards shared with the team, the same way (#777).
    await db.dashboard.where('shared_with_team_id').anyOf(teams).delete();
    await db.issue_template.where('team_id').anyOf(teams).delete();
    await db.document_template.where('team_id').anyOf(teams).delete();
    await deleteDocuments(db, await db.document.where('team_id').anyOf(teams).primaryKeys());
    await db.team.bulkDelete(teams);
  }
}

/** Rows of one bulk call: a first sync can have more than a million of one entity (#617). */
const BULK_ROWS = 5000;

/**
 * Step 2 of a pull: applies `changes` in array order. Runs of the same entity and op are written in bulk calls. A
 * delete of a row that isn't there is a no-op; a delete of an issue takes the rows under it along.
 */
export async function applyChanges(db: LocalDatabase, changes: readonly SyncChange[]): Promise<void> {
  let start = 0;
  while (start < changes.length) {
    const first = changes[start] as SyncChange;
    let end = start + 1;
    while (end < changes.length && end - start < BULK_ROWS) {
      const next = changes[end] as SyncChange;
      if (next.entity !== first.entity || next.op !== first.op) break;
      end++;
    }
    const run = changes.slice(start, end);
    const entity: SyncEntity = first.entity;
    if (first.op === 'upsert') {
      const rows = run.flatMap((change) => (change.op === 'upsert' ? [change.row] : []));
      // The rows match the table: an upsert's `row` is parsed by the schema of its `entity`.
      await (db[entity] as LocalDatabase['issue']).bulkPut(rows as never[]);
    } else if (entity === 'issue') {
      await deleteIssues(
        db,
        run.map((change) => change.id),
      );
    } else {
      await db[entity].bulkDelete(run.map((change) => change.id));
    }
    start = end;
  }
}

function withoutAll(values: readonly string[], removed: readonly string[]): string[] {
  const drop = new Set(removed);
  return values.filter((value) => !drop.has(value));
}

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  const set = new Set(a);
  return set.size === new Set(b).size && b.every((value) => set.has(value));
}

/** Whether the stored sync state is the one a pull was sent with. */
function isSentState(meta: SyncMeta, sent: Pick<SyncState, 'cursor' | 'held'>): boolean {
  return (
    meta.cursor === sent.cursor &&
    sameSet(meta.held_teams, sent.held.teams) &&
    sameSet(meta.held_projects, sent.held.projects)
  );
}

function union(values: readonly string[], added: readonly string[]): string[] {
  return [...new Set([...values, ...added])];
}

/**
 * Applies a `changes` pull response in one local transaction: purge, changes, the new cursor and held sets
 * (`held = (held − purge) ∪ bootstrap`), removal of `applied` entries the pull covers, then `inTransaction`. If any
 * step throws, nothing is written, and the next pull sends the same cursor. With `sentWith`, a response to a pull
 * sent from another state than the stored one is stale and writes nothing (an out-of-order answer).
 */
export async function applyPullChanges<T = undefined>(
  db: LocalDatabase,
  response: PullChanges,
  options: ApplyPullOptions<T>,
): Promise<ApplyPullResult<T>> {
  return db.transaction('rw', tables(db), async () => {
    const meta = await readOwnMeta(db);
    if (options.sentWith && !isSentState(meta, options.sentWith)) {
      return { stale: true, removedMutationIds: [], result: undefined };
    }
    await purgeScopes(db, response.purge);
    await applyChanges(db, response.changes);
    await db.meta.put({
      ...meta,
      cursor: response.cursor,
      held_teams: union(withoutAll(meta.held_teams, response.purge.teams), response.bootstrap.teams),
      held_projects: union(withoutAll(meta.held_projects, response.purge.projects), response.bootstrap.projects),
    });
    const covered = await db.queue
      .filter(
        (entry) =>
          entry.state === 'applied' && entry.applied_mark !== null && entry.applied_mark <= options.resultMarkAtSend,
      )
      .toArray();
    await db.queue.bulkDelete(covered.map((entry) => entry.seq));
    const result = options.inTransaction ? await options.inTransaction(db) : undefined;
    return { stale: false, removedMutationIds: covered.map((entry) => entry.mutation_id), result };
  });
}

/**
 * Deletes the confirmed copy, the cursor and the held sets at once, keeping the queue and the `client_id`. For a
 * `reset` pull response: the next pull is a full download (`cursor: null`). Throws `CopyTakenError`, writing nothing,
 * when the copy is another build's by now (as `applyPullChanges` does).
 */
export async function resetConfirmedCopy(db: LocalDatabase): Promise<void> {
  await db.transaction('rw', tables(db), async () => {
    const meta = await readOwnMeta(db);
    await Promise.all(ENTITY_TABLES.map((entity) => db[entity].clear()));
    await db.meta.put({
      ...meta,
      cursor: null,
      held_teams: [],
      held_projects: [],
    });
  });
}
