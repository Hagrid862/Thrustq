/**
 * The keyboard drag of a board card (#191, accessibility.md "Board"), apart from React: `Space` picks the selected card
 * up, `←` `→` choose the status it would land in, `Space` drops it and `Esc` puts it back. It does the same as a pointer
 * drag (#192): a drop changes only the status, and inside a column the order stays priority, then newest, so there is
 * no position to choose and `↑` `↓` do nothing but say so.
 */
import type { IssueFilterContext, IssueStatus } from '@thrustq/shared';
import { type FilterableIssue, type IssueFilters, isFiltering, matchesFilters } from '../filters/model';
import { WORKFLOW_STATUS_ORDER } from '../store';

/** A card that is picked up: the issue, the ID people read and the status it would land in if it were dropped now. */
export type Lift = { issueId: string; key: string; target: IssueStatus };

export type LiftStep = 'left' | 'right';

/** The status one column over, or the same one at the end of the board (no wrapping, like the selection). */
export function stepTarget(target: IssueStatus, step: LiftStep): IssueStatus {
  const index = WORKFLOW_STATUS_ORDER.indexOf(target);
  const next = WORKFLOW_STATUS_ORDER[index + (step === 'left' ? -1 : 1)];
  return next ?? target;
}

/** The status to set when the lifted card is dropped, or `null` when it is over the status it already has. */
export function liftedChange(lift: Lift, currentStatus: IssueStatus): IssueStatus | null {
  return lift.target === currentStatus ? null : lift.target;
}

/**
 * Whether the card would be hidden by the active filter once it has `status`: the board shows only the cards that match,
 * so a drop into a status the filter leaves out takes the card off the board. Always `false` without a filter. `context`
 * is the one the board filters with (`filterContext`): the date and cycle conditions read the clock and the cycles' dates.
 */
export function hiddenByFilter(
  issue: FilterableIssue,
  status: IssueStatus,
  filters: IssueFilters | undefined,
  labelIds: (issue: FilterableIssue) => readonly string[],
  context?: IssueFilterContext,
): boolean {
  if (!filters || !isFiltering(filters)) return false;
  return !matchesFilters({ ...issue, status }, filters, labelIds, context);
}

/** What the live region says, in the words of the pointer drag's announcements (`dragAnnouncements`). */
export const liftSays = {
  pickedUp: (key: string) => `Picked up ${key}. Left and right arrows choose a status, Space drops it, Escape cancels.`,
  over: (statusName: string) => `Over ${statusName}.`,
  edge: (statusName: string) => `Still over ${statusName}: there is no status further that way.`,
  order: 'A card sits in its column by priority, then newest. Left and right arrows choose a status.',
  moved: (key: string, statusName: string) => `Moved ${key} to ${statusName}.`,
  movedHidden: (key: string, statusName: string) => `${key} moved to ${statusName}, hidden by the filter.`,
  stays: (key: string, statusName: string) => `${key} stays in ${statusName}.`,
  canceled: (key: string, statusName: string) => `Move canceled. ${key} stays in ${statusName}.`,
  gone: (key: string) => `${key} is no longer on the board. Move canceled.`,
};
