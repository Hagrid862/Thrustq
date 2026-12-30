/**
 * A pull applied to the in-memory confirmed copy: the same writes `applyPullChanges` makes to the local database
 * (sync-protocol.md, What the client does with a pull), so memory and disk hold the same rows after it.
 */
import type { SyncChange, SyncEntity } from '@thrustq/shared';
import type { PullChanges } from '../local-db';
import type { StoreTransaction } from './store';
import { type AnyRow, type TableRows, tableOf } from './tables';

function deleteWhere(tx: StoreTransaction, entity: SyncEntity, matches: (row: AnyRow) => boolean): string[] {
  const ids: string[] = [];
  for (const row of tableOf(tx.confirmed, entity).values()) if (matches(row)) ids.push(row.id);
  for (const id of ids) tx.deleteConfirmed(entity, id);
  return ids;
}

/**
 * Deletes issues and every row under them: aliases, labels, comments, reactions, Activity with its refs, markers, the person's
 * notifications and subscriptions, and the relations that name them on either end.
 */
function deleteIssues(tx: StoreTransaction, issueIds: ReadonlySet<string>): void {
  if (issueIds.size === 0) return;
  const underIssue = (row: AnyRow) => issueIds.has(row.issue_id as string);
  const events = new Set(deleteWhere(tx, 'activity_event', underIssue));
  if (events.size > 0) deleteWhere(tx, 'activity_event_ref', (row) => events.has(row.activity_event_id as string));
  for (const entity of [
    'issue_alias',
    'issue_label',
    'issue_git_link',
    'issue_github',
    'comment',
    'reaction',
    'assignment_marker',
    'notification',
    'issue_subscription',
    'issue_reminder',
  ] as const) {
    deleteWhere(tx, entity, underIssue);
  }
  deleteWhere(
    tx,
    'issue_relation',
    (row) => issueIds.has(row.issue_id as string) || issueIds.has(row.related_issue_id as string),
  );
  for (const id of issueIds) tx.deleteConfirmed('issue', id);
}

/** Deletes documents (#710) and their comments: what a lost team or project takes along. */
function deleteDocuments(tx: StoreTransaction, matches: (row: AnyRow) => boolean): void {
  const ids = new Set(deleteWhere(tx, 'document', matches));
  if (ids.size === 0) return;
  for (const entity of ['document_comment', 'notification', 'page_subscription'] as const) {
    deleteWhere(tx, entity, (row) => ids.has(row.document_id as string));
  }
}

/** Step 1: lost projects with everything in them and every reference to them, then lost teams. */
function purgeScopes(tx: StoreTransaction, purge: PullChanges['purge']): void {
  const projects = new Set(purge.projects);
  if (projects.size > 0) {
    const inProject = (row: AnyRow) => projects.has(row.project_id as string);
    const issues = new Set<string>();
    for (const issue of tx.confirmed.issue.values()) if (projects.has(issue.project_id)) issues.add(issue.id);
    deleteIssues(tx, issues);
    deleteWhere(tx, 'project_member', inProject);
    deleteWhere(tx, 'milestone', inProject);
    deleteWhere(tx, 'project_update', inProject);
    deleteWhere(tx, 'initiative_project', inProject);
    // A template that names a project is delivered with it (#703).
    deleteWhere(tx, 'issue_template', inProject);
    deleteDocuments(tx, inProject);
    deleteWhere(tx, 'project_update_comment', inProject);
    deleteWhere(tx, 'project_update_reaction', inProject);
    for (const id of projects) tx.deleteConfirmed('project', id);
    deleteWhere(tx, 'activity_event_ref', inProject);
    deleteWhere(tx, 'issue_alias', inProject);
    // A view shared with a team (#444) is delivered with its project too; a personal view of it stays (F19).
    deleteWhere(tx, 'saved_view', (row) => inProject(row) && row.shared_with_team_id !== null);
  }
  const teams = new Set(purge.teams);
  if (teams.size > 0) {
    deleteWhere(tx, 'team_member', (row) => teams.has(row.team_id as string));
    deleteWhere(tx, 'team_status', (row) => teams.has(row.team_id as string));
    deleteWhere(tx, 'cycle', (row) => teams.has(row.team_id as string));
    deleteDocuments(tx, (row) => teams.has(row.team_id as string));
    deleteWhere(tx, 'issue_template', (row) => teams.has(row.team_id as string));
    deleteWhere(tx, 'document_template', (row) => teams.has(row.team_id as string));
    // The views shared with the team, the person's own included: they are delivered with the team (#444).
    deleteWhere(tx, 'saved_view', (row) => teams.has(row.shared_with_team_id as string));
    // Dashboards shared with the team, the same way (#777).
    deleteWhere(tx, 'dashboard', (row) => teams.has(row.shared_with_team_id as string));
    for (const id of teams) tx.deleteConfirmed('team', id);
  }
}

/** Step 2: `changes` in order. Consecutive issue deletes cascade together, so each child table is read once. */
function applyChanges(tx: StoreTransaction, changes: readonly SyncChange[]): void {
  let issueDeletes = new Set<string>();
  const flush = () => {
    deleteIssues(tx, issueDeletes);
    issueDeletes = new Set();
  };
  for (const change of changes) {
    if (change.op === 'delete' && change.entity === 'issue') {
      issueDeletes.add(change.id);
      continue;
    }
    flush();
    if (change.op === 'upsert') tx.putConfirmed(change.entity, change.row);
    else tx.deleteConfirmed(change.entity, change.id);
  }
  flush();
}

/** The rows of a download of the whole copy (`cursor: null`): what an empty database holds after writing it. */
export function snapshotRows(response: PullChanges): TableRows {
  const tables = new Map<SyncEntity, Map<string, unknown>>();
  for (const change of response.changes) {
    let rows = tables.get(change.entity);
    if (!rows) {
      rows = new Map();
      tables.set(change.entity, rows);
    }
    if (change.op === 'upsert') rows.set(change.id, change.row);
    else rows.delete(change.id);
  }
  return Object.fromEntries([...tables].map(([entity, rows]) => [entity, rows.values()])) as TableRows;
}

export function applyPullToStore(tx: StoreTransaction, response: PullChanges): void {
  purgeScopes(tx, response.purge);
  applyChanges(tx, response.changes);
}
