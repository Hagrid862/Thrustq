'use client';

import { useQuery } from '../store';
import { isArchived } from './archived';
import { type IssueMutation, useIssueMutation } from './use-issue-mutation';

/**
 * Whether the issue is in an archived project. Such an issue is read-only: the server refuses every change to it
 * (`archived`), so nothing on screen offers one. It stays in team lists, My issues and search.
 */
export function useIssueArchived(issueId: string | null | undefined): boolean {
  return useQuery(`issue-archived:${issueId}`, (query) => !!issueId && isArchived(query, issueId));
}

/** The issues that can still be changed, in the order given: a bulk change leaves the archived ones alone. */
export function useEditableIssueIds(issueIds: readonly string[]): string[] {
  return useQuery(`editable:${issueIds.join(',')}`, (query) => issueIds.filter((id) => !isArchived(query, id)));
}

/** `useIssueMutation` for what edits one issue: `canEdit` is also `false` while its project is archived. */
export function useIssueEditing(issueId: string): IssueMutation {
  const mutation = useIssueMutation();
  const archived = useIssueArchived(issueId);
  return archived ? { ...mutation, canEdit: false } : mutation;
}
