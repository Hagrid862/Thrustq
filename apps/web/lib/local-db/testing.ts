/**
 * Test helpers for the local database: a fresh in-memory IndexedDB per test, and rows of the spec's example cast
 * (sync-protocol.md, Conventions). Imported only by tests.
 */
import type { SyncChange, SyncRow } from '@thrustq/shared';
import { Dexie } from 'dexie';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import type { PullChanges } from './confirmed-copy';
import { clearJournals } from './journal';

/** Points Dexie and the global `indexedDB` at a new, empty fake IndexedDB. */
export function useFreshIndexedDb(): IDBFactory {
  const factory = new IDBFactory();
  Dexie.dependencies.indexedDB = factory;
  Dexie.dependencies.IDBKeyRange = IDBKeyRange;
  globalThis.indexedDB = factory;
  // The journal of the databases that are now gone (tests with a DOM share one `localStorage` per file).
  if (typeof window !== 'undefined') clearJournals();
  return factory;
}

/** A `localStorage` of its own, for tests without a DOM (Node has none that works). */
export function memoryStorage(): Storage {
  const items = new Map<string, string>();
  return {
    get length() {
      return items.size;
    },
    key: (index) => [...items.keys()][index] ?? null,
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, String(value)),
    removeItem: (key) => void items.delete(key),
    clear: () => items.clear(),
  };
}

/** `01939000-0000-7000-8000-000000000<suffix>`, the cast's IDs. */
export const id = (suffix: string) => `01939000-0000-7000-8000-${suffix.padStart(12, '0')}`;

export const WORKSPACE = id('1');
export const ANA = id('a1');
export const BEN = id('a2');
export const TEAM = id('b1');
export const WEB = id('c1');
export const SEC = id('c2');
export const OPS = id('c3');

const at = '2026-12-08T09:00:00.000Z';

export const rows = {
  workspace: (): SyncRow<'workspace'> => ({
    id: WORKSPACE,
    name: 'Acme',
    slug: 'acme',
    created_at: at,
    updated_at: at,
  }),
  user: (
    userId: string,
    name: string | null,
    email = `${(name ?? 'x').toLowerCase()}@example.com`,
  ): SyncRow<'user'> => ({
    id: userId,
    email,
    name,
  }),
  workspaceMember: (
    memberId: string,
    userId: string,
    role: SyncRow<'workspace_member'>['role'] = 'member',
    removedAt: string | null = null,
  ): SyncRow<'workspace_member'> => ({
    id: memberId,
    workspace_id: WORKSPACE,
    user_id: userId,
    role,
    removed_at: removedAt,
    created_at: at,
    updated_at: at,
  }),
  team: (teamId = TEAM): SyncRow<'team'> => ({
    id: teamId,
    workspace_id: WORKSPACE,
    name: 'Web',
    default_project_id: WEB,
    access: 'private',
    parent_id: null,
    estimate_scale: 'none',
    cycles_enabled: false,
    cycle_length_weeks: 2,
    cycle_start_weekday: 1,
    cycle_settings_by: null,
    cycle_cooldown_weeks: 0,
    cycle_auto_add: false,
    auto_close_months: null,
    auto_archive_months: null,
    lifecycle_settings_by: null,
    triage_enabled: false,
    sla_urgent_hours: null,
    sla_high_hours: null,
    sla_medium_hours: null,
    sla_low_hours: null,
    created_at: at,
    updated_at: at,
  }),
  teamMember: (memberId: string, teamId = TEAM): SyncRow<'team_member'> => ({
    id: memberId,
    team_id: teamId,
    user_id: ANA,
    created_at: at,
  }),
  cycle: (cycleId: string, number: number, teamId = TEAM): SyncRow<'cycle'> => ({
    id: cycleId,
    workspace_id: WORKSPACE,
    team_id: teamId,
    number,
    name: null,
    starts_on: '2026-12-14',
    ends_on: '2026-12-27',
    description: '',
    created_at: at,
  }),
  project: (projectId: string, prefix: string): SyncRow<'project'> => ({
    id: projectId,
    workspace_id: WORKSPACE,
    team_id: TEAM,
    name: prefix,
    prefix,
    access: 'public',
    archived_at: null,
    description: '',
    icon: null,
    color: null,
    status: 'backlog',
    priority: 'none',
    lead_id: null,
    start_date: null,
    target_date: null,
    created_at: at,
    updated_at: at,
  }),
  projectMember: (memberId: string, projectId: string): SyncRow<'project_member'> => ({
    id: memberId,
    project_id: projectId,
    user_id: ANA,
    created_at: at,
  }),
  issue: (issueId: string, projectId: string, number = 1): SyncRow<'issue'> => ({
    id: issueId,
    project_id: projectId,
    number,
    title: `Issue ${number}`,
    description: '',
    description_version: 0,
    status: 'todo',
    priority: 'none',
    assignee_id: null,
    creator_id: ANA,
    parent_id: null,
    due_date: null,
    cycle_id: null,
    milestone_id: null,
    status_id: null,
    estimate: null,
    completed_at: null,
    archived_at: null,
    sla_started_at: null,
    sla_breaches_at: null,
    sla_completed_at: null,
    snoozed_until: null,
    created_at: at,
    updated_at: at,
  }),
  alias: (aliasId: string, issueId: string, projectId: string, number = 1): SyncRow<'issue_alias'> => ({
    id: aliasId,
    issue_id: issueId,
    project_id: projectId,
    number,
    created_at: at,
  }),
  issueLabel: (rowId: string, issueId: string): SyncRow<'issue_label'> => ({
    id: rowId,
    issue_id: issueId,
    label_id: id('f1'),
    created_at: at,
  }),
  /** `issueId` blocks (or, with another `type`, relates to) `relatedIssueId`. */
  issueRelation: (
    rowId: string,
    issueId: string,
    relatedIssueId: string,
    type: SyncRow<'issue_relation'>['type'] = 'blocks',
  ): SyncRow<'issue_relation'> => ({
    id: rowId,
    workspace_id: WORKSPACE,
    issue_id: issueId,
    related_issue_id: relatedIssueId,
    type,
    created_by: ANA,
    created_at: at,
  }),
  /** Ana's unread notification about `issueId`. */
  notification: (rowId: string, issueId: string): SyncRow<'notification'> => ({
    id: rowId,
    workspace_id: WORKSPACE,
    user_id: ANA,
    issue_id: issueId,
    type: 'commented',
    actor_id: BEN,
    comment_id: null,
    data: {},
    read_at: null,
    snoozed_until: null,
    archived_at: null,
    created_at: at,
  }),
  /** Ana's reminder on `issueId`, far ahead. */
  reminder: (rowId: string, issueId: string): SyncRow<'issue_reminder'> => ({
    id: rowId,
    workspace_id: WORKSPACE,
    user_id: ANA,
    issue_id: issueId,
    remind_at: '2099-01-01T09:00:00.000Z',
    created_at: at,
  }),
  /** Ana's manual unsubscribe from `issueId`. */
  subscription: (rowId: string, issueId: string, subscribed = false): SyncRow<'issue_subscription'> => ({
    id: rowId,
    user_id: ANA,
    issue_id: issueId,
    subscribed,
    created_at: at,
  }),
  /** Ana's switches for comments in the workspace. */
  preference: (rowId: string): SyncRow<'notification_preference'> => ({
    id: rowId,
    workspace_id: WORKSPACE,
    user_id: ANA,
    type: 'commented',
    in_app: true,
    email: true,
  }),
  /** Ana's closed Backlog group. */
  collapse: (rowId: string): SyncRow<'group_collapse'> => ({
    id: rowId,
    workspace_id: WORKSPACE,
    user_id: ANA,
    status: 'backlog',
    collapsed: true,
  }),
  /** A favorite of Ana's: an issue, first in the list, unless another target is named. */
  favorite: (
    rowId: string,
    targetId: string,
    { kind = 'issue', position = 1 }: { kind?: SyncRow<'favorite'>['kind']; position?: number } = {},
  ): SyncRow<'favorite'> => ({
    id: rowId,
    workspace_id: WORKSPACE,
    user_id: ANA,
    kind,
    target_id: targetId,
    position,
  }),
  /** A template of the workspace with nothing preset, unless overridden. */
  template: (rowId: string, overrides: Partial<SyncRow<'issue_template'>> = {}): SyncRow<'issue_template'> => ({
    id: rowId,
    workspace_id: WORKSPACE,
    team_id: null,
    name: 'Bug report',
    title: '',
    description: '',
    status: null,
    status_id: null,
    priority: null,
    assignee_id: null,
    label_ids: [],
    project_id: null,
    due_in_days: null,
    estimate: null,
    sub_issues: [],
    repeat_unit: null,
    repeat_every: null,
    repeat_from: null,
    repeat_next: null,
    repeat_last: null,
    repeat_by: null,
    created_by: ANA,
    created_at: at,
    updated_at: at,
    ...overrides,
  }),
  comment: (commentId: string, issueId: string): SyncRow<'comment'> => ({
    id: commentId,
    issue_id: issueId,
    author_id: ANA,
    body: 'Hi',
    edited_at: null,
    parent_id: null,
    resolved_at: null,
    resolved_by: null,
    external_author: null,
    created_at: at,
  }),
  event: (eventId: string, issueId: string): SyncRow<'activity_event'> => ({
    id: eventId,
    issue_id: issueId,
    actor_id: ANA,
    kind: 'status_changed',
    data: {},
    comment_id: null,
    created_at: at,
  }),
  eventRef: (refId: string, eventId: string, projectId: string): SyncRow<'activity_event_ref'> => ({
    id: refId,
    activity_event_id: eventId,
    side: 'from',
    project_id: projectId,
    number: 1,
  }),
  marker: (markerId: string, issueId: string): SyncRow<'assignment_marker'> => ({
    id: markerId,
    issue_id: issueId,
    user_id: ANA,
    assigned_at: at,
    assignment_seen_at: null,
  }),
  /** A document of the workspace unless a team or project is given. */
  document: (documentId: string, overrides: Partial<SyncRow<'document'>> = {}): SyncRow<'document'> => ({
    id: documentId,
    workspace_id: WORKSPACE,
    team_id: null,
    project_id: null,
    parent_id: null,
    title: 'A document',
    content: '',
    content_version: 0,
    creator_id: ANA,
    updated_by: ANA,
    icon: null,
    color: null,
    reactions: [],
    created_at: at,
    updated_at: at,
    ...overrides,
  }),
  /** A document template of the workspace unless a team is given. */
  documentTemplate: (
    templateId: string,
    overrides: Partial<SyncRow<'document_template'>> = {},
  ): SyncRow<'document_template'> => ({
    id: templateId,
    workspace_id: WORKSPACE,
    team_id: null,
    name: 'A template',
    title: 'Untitled',
    content: '',
    icon: null,
    color: null,
    created_by: ANA,
    created_at: at,
    updated_at: at,
    ...overrides,
  }),
  /** A dashboard of Ana's: personal unless `shared_with_team_id` is given. */
  dashboard: (dashboardId: string, overrides: Partial<SyncRow<'dashboard'>> = {}): SyncRow<'dashboard'> => ({
    id: dashboardId,
    user_id: ANA,
    workspace_id: WORKSPACE,
    name: 'A dashboard',
    shared_with_team_id: null,
    charts: [],
    created_at: at,
    updated_at: at,
    ...overrides,
  }),
  documentComment: (commentId: string, documentId: string): SyncRow<'document_comment'> => ({
    id: commentId,
    workspace_id: WORKSPACE,
    document_id: documentId,
    parent_id: null,
    author_id: ANA,
    body: 'A comment',
    reactions: [],
    edited_at: null,
    resolved_at: null,
    resolved_by: null,
    created_at: at,
  }),
  /** A saved view of Ana's: personal unless `shared_with_team_id` is given. */
  savedView: (viewId: string, overrides: Partial<SyncRow<'saved_view'>> = {}): SyncRow<'saved_view'> => ({
    id: viewId,
    user_id: ANA,
    workspace_id: WORKSPACE,
    name: 'A view',
    scope: 'team',
    project_id: null,
    team_id: TEAM,
    shared_with_team_id: null,
    filters: {},
    layout: 'list',
    display: null,
    created_at: at,
    updated_at: at,
    ...overrides,
  }),
};

/** An upsert change of a row. */
export function upsert<E extends SyncChange['entity']>(entity: E, row: SyncRow<E>): SyncChange {
  return { entity, id: row.id, op: 'upsert', row } as SyncChange;
}

export function remove(entity: SyncChange['entity'], rowId: string): SyncChange {
  return { entity, id: rowId, op: 'delete' };
}

/** A `changes` response; unspecified lists are empty. */
export function pull(
  cursor: string,
  changes: SyncChange[],
  scopes: {
    purge?: Partial<PullChanges['purge']>;
    bootstrap?: Partial<PullChanges['bootstrap']>;
  } = {},
): PullChanges {
  return {
    type: 'changes',
    cursor,
    purge: { teams: [], projects: [], ...scopes.purge },
    bootstrap: { workspace: false, teams: [], projects: [], ...scopes.bootstrap },
    changes,
  };
}
