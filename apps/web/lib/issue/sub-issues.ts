/**
 * The logic of the sub-issues block (F9, components.md `issue/sub-issues`), apart from React: who may have
 * sub-issues, the `issue.create` arguments of a new one, and how the progress reads.
 */
import type { MutationArgs, SyncRow } from '@thrustq/shared';

/**
 * Whether the issue can have sub-issues. The UI has one level (scope): a sub-issue has none, so the server's
 * `invalid_parent` (a parent that has a parent) is never asked for.
 */
export function canHaveSubIssues(issue: Pick<SyncRow<'issue'>, 'parent_id'>): boolean {
  return issue.parent_id === null;
}

/**
 * The `issue.create` arguments of a sub-issue: the parent's project, the parent as its parent and nothing else, so the
 * server's defaults (Backlog, no priority, nobody assigned) stay the one source of them, as in quick create.
 */
export function subIssueArgs(
  parent: Pick<SyncRow<'issue'>, 'id' | 'project_id'>,
  title: string,
  id: string,
): MutationArgs<'issue.create'> {
  return { id, project_id: parent.project_id, parent_id: parent.id, title: title.trim() };
}

/** "1/3", the progress as it is written (glossary: done of total). */
export function progressText({ done, total }: { done: number; total: number }): string {
  return `${done}/${total}`;
}

/** "1 of 3 sub-issues done", the progress as it is read (accessibility.md). */
export function progressLabel({ done, total }: { done: number; total: number }): string {
  return `${done} of ${total} sub-issue${total === 1 ? '' : 's'} done`;
}
