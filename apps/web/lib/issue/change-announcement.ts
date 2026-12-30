import type { IssuePriority, IssueStatus } from '@thrustq/shared';
import { priorityNames } from '../../components/priority-icon';
import { statusNames } from '../../components/status-icon';

/**
 * What a screen reader hears after the person's own change (accessibility.md, Optimistic updates; #389). The words are
 * the ones the rollback toasts and the issue view use for the same values (glossary), so a change reads the same
 * wherever it was made.
 */
export const statusChangeText = (status: IssueStatus, name: string = statusNames[status]) => `Status set to ${name}`;

export const priorityChangeText = (priority: IssuePriority) => `Priority set to ${priorityNames[priority]}`;

/** `name` is the person's display name, or `null` for "Unassigned". */
export const assigneeChangeText = (name: string | null) => (name === null ? 'Unassigned' : `Assigned to ${name}`);

/** The labels the issue has after the change, not the one that was toggled, so a screen reader hears the result. */
export const labelsChangeText = (names: readonly string[]) =>
  names.length === 0 ? 'Labels: none' : `Labels: ${names.join(', ')}`;
