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

type Placed = Pick<SyncRow<'issue'>, 'id' | 'project_id' | 'parent_id'>;

/**
 * Whether `issue` can go under `parent`, the rule the server enforces with `invalid_parent` (#202): another issue, in
 * the same project, a `parent` that is no sub-issue itself, and an `issue` with no sub-issues of its own (one level).
 * `issueHasSubIssues` is whether `issue` has sub-issues now. An `issue` that has a parent already can be moved under
 * another: that is allowed (last write wins).
 */
export function canBeSubIssueOf(issue: Placed, parent: Placed, issueHasSubIssues: boolean): boolean {
  return (
    issue.id !== parent.id && issue.project_id === parent.project_id && parent.parent_id === null && !issueHasSubIssues
  );
}

/**
 * Whether the picker of "Add existing issue…" lists `candidate` for `parent`: it can be a sub-issue of it
 * (`canBeSubIssueOf`) and is not a sub-issue already, of this issue or of another (scope of #451).
 */
export function isAddableSubIssue(candidate: Placed, parent: Placed, candidateHasSubIssues: boolean): boolean {
  return candidate.parent_id === null && canBeSubIssueOf(candidate, parent, candidateHasSubIssues);
}

/** The `issue.set_parent` arguments: `parentId` `null` makes the issue a top-level issue again. */
export function setParentArgs(issueId: string, parentId: string | null): MutationArgs<'issue.set_parent'> {
  return { issue_id: issueId, parent_id: parentId };
}

/** What a screen reader hears once the person's own change is accepted (#389); `key` is the other issue's ID. */
export const subIssueAddedText = (key: string) => `${key} added as a sub-issue`;
export const parentSetText = (key: string) => `Parent set to ${key}`;
export const parentRemovedText = 'Parent removed';

/** "1/3", the progress as it is written (glossary: done of total). */
export function progressText({ done, total }: { done: number; total: number }): string {
  return `${done}/${total}`;
}

/** "1 of 3 sub-issues done", the progress as it is read (accessibility.md). */
export function progressLabel({ done, total }: { done: number; total: number }): string {
  return `${done} of ${total} sub-issue${total === 1 ? '' : 's'} done`;
}
