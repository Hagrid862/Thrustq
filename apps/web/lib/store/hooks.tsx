'use client';

/**
 * React access to the store: a provider and selector hooks on `useSyncExternalStore`. Each hook re-renders its
 * component only when the topics its selector read changed and the result differs.
 */
import type { IssueStatus, SyncEntity, SyncRow } from '@thrustq/shared';
import { createContext, type ReactNode, useContext, useMemo, useSyncExternalStore } from 'react';
import {
  type IssueByKey,
  type IssueGroup,
  type IssueScope,
  LIST_STATUS_ORDER,
  type Query,
  Selection,
  selectHasNewAssignment,
  selectIssueByKey,
  selectIssueGroups,
  selectIssueLabels,
  selectNewAssignmentCount,
  selectProjectsOf,
  selectTeamsOf,
} from './query';
import type { Store, StoreStatus } from './store';

const StoreContext = createContext<Store | null>(null);

export function StoreProvider({ store, children }: { store: Store; children: ReactNode }) {
  return <StoreContext.Provider value={store}>{children}</StoreContext.Provider>;
}

/** The store of the signed-in person's workspace. */
export function useStore(): Store {
  const store = useContext(StoreContext);
  if (!store) throw new Error('useStore needs a StoreProvider');
  return store;
}

/** Subscribes to a `Selection`. Make it with `useMemo`, so it lives as long as its inputs. */
export function useSelection<T>(selection: Selection<T>): T {
  return useSyncExternalStore(selection.subscribe, selection.getSnapshot, selection.getSnapshot);
}

/**
 * Any selector. `select` must be a pure function of the query and `key`; a new `key` makes a new selection. For the
 * cases the named hooks below don't cover.
 */
export function useQuery<T>(key: string, select: (query: Query) => T): T {
  const store = useStore();
  // `select` is a function of `key`, so the selection depends on the key only.
  // biome-ignore lint/correctness/useExhaustiveDependencies: see above
  const selection = useMemo(() => new Selection(store, select), [store, key]);
  return useSelection(selection);
}

export function useStoreStatus(): StoreStatus {
  return useQuery('status', (query) => query.status());
}

/** A visible row by ID: one map lookup. */
export function useRow<E extends SyncEntity>(entity: E, id: string | null | undefined): SyncRow<E> | undefined {
  return useQuery(`row:${entity}:${id}`, (query) => (id ? query.row(entity, id) : undefined));
}

export function useIssue(id: string | null | undefined): SyncRow<'issue'> | undefined {
  return useRow('issue', id);
}

/** An issue by a key such as `WEB-42`, current or old: two map lookups. */
export function useIssueByKey(key: string): IssueByKey | null {
  return useQuery(`key:${key}`, (query) => selectIssueByKey(query, key));
}

/** List groups (default) or board columns (`WORKFLOW_STATUS_ORDER`) of a project, a team or an assignee. */
export function useIssueGroups(scope: IssueScope, order: readonly IssueStatus[] = LIST_STATUS_ORDER): IssueGroup[] {
  const key = `groups:${JSON.stringify(scope)}:${order.join(',')}`;
  return useQuery(key, (query) => selectIssueGroups(query, scope, order));
}

export function useTeamsOf(userId: string): SyncRow<'team'>[] {
  return useQuery(`teams:${userId}`, (query) => selectTeamsOf(query, userId));
}

export function useProjectsOf(teamId: string, options: { archived?: boolean } = {}): SyncRow<'project'>[] {
  const archived = options.archived ?? false;
  return useQuery(`projects:${teamId}:${archived}`, (query) => selectProjectsOf(query, teamId, { archived }));
}

export function useNewAssignmentCount(userId: string): number {
  return useQuery(`new-count:${userId}`, (query) => selectNewAssignmentCount(query, userId));
}

export function useHasNewAssignment(issueId: string, userId: string): boolean {
  return useQuery(`new:${issueId}:${userId}`, (query) => selectHasNewAssignment(query, issueId, userId));
}

export function useIssueLabels(issueId: string): SyncRow<'label'>[] {
  return useQuery(`labels:${issueId}`, (query) => selectIssueLabels(query, issueId));
}

/** Comment IDs of an issue, oldest first. */
export function useCommentIds(issueId: string): readonly string[] {
  return useQuery(`comments:${issueId}`, (query) => query.ids('commentsByIssue', issueId));
}

/** Activity IDs of an issue, oldest first. */
export function useActivityIds(issueId: string): readonly string[] {
  return useQuery(`activity:${issueId}`, (query) => query.ids('activityByIssue', issueId));
}
