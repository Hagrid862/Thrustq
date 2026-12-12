'use client';

import { useCreateIssue } from './create-issue-provider';
import { EmptyState } from './empty-state';

/**
 * The first-run empty state (F1 step 7) with its Create issue button wired to the create issue form (#105). Create
 * project comes with #181. A client component, because a server page can't hand a function to the button.
 */
export function FirstRunEmptyState() {
  const createIssue = useCreateIssue();
  return <EmptyState kind="first-run" onCreateIssue={() => createIssue.open()} />;
}
