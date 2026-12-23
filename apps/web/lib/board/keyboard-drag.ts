/**
 * The keyboard drag of a board card (#191, accessibility.md "Board"), apart from React: `Space` picks the selected card
 * up, `←` `→` choose the column it would land in, `Space` drops it and `Esc` puts it back. It does the same as a pointer
 * drag (#192): a drop changes only what the columns stand for, and inside a column the order is the board's, so there is
 * no position to choose and `↑` `↓` do nothing but say so.
 */
import type { IssueFilterContext } from '@thrustq/shared';
import { type FilterableIssue, type IssueFilters, isFiltering, matchesFilters } from '../filters/model';

/** A card that is picked up: the issue, the ID people read and the column it would land in if it were dropped now. */
export type Lift = { issueId: string; key: string; target: string };

export type LiftStep = 'left' | 'right';

/** The column one over, or the same one at the end of the board (no wrapping, like the selection). */
export function stepTarget(columns: readonly string[], target: string, step: LiftStep): string {
  const index = columns.indexOf(target);
  if (index < 0) return target;
  return columns[index + (step === 'left' ? -1 : 1)] ?? target;
}

/** The column to move to when the lifted card is dropped, or `null` when it is over the one it is in. */
export function liftedChange(lift: Lift, current: string): string | null {
  return lift.target === current ? null : lift.target;
}

/**
 * Whether the card would be hidden by the active filter once `patch` is applied: the board shows only the cards that
 * match, so a drop into a column the filter leaves out takes the card off the board. Always `false` without a filter. `context`
 * is the one the board filters with (`filterContext`): the date and cycle conditions read the clock and the cycles' dates.
 */
export function hiddenByFilter(
  issue: FilterableIssue,
  patch: Partial<FilterableIssue>,
  filters: IssueFilters | undefined,
  labelIds: (issue: FilterableIssue) => readonly string[],
  context?: IssueFilterContext,
): boolean {
  if (!filters || !isFiltering(filters)) return false;
  return !matchesFilters({ ...issue, ...patch }, filters, labelIds, context);
}

/** What the live region says, in the words of the pointer drag's announcements (`dragAnnouncements`). `noun` is what
 * the columns are: a status, a priority, an assignee or a cycle. */
export const liftSays = {
  pickedUp: (key: string, noun = 'status') =>
    `Picked up ${key}. Left and right arrows choose ${an(noun)}, Space drops it, Escape cancels.`,
  over: (name: string) => `Over ${name}.`,
  edge: (name: string, noun = 'status') => `Still over ${name}: there is no ${noun} further that way.`,
  order: (noun = 'status', byPriority = true) =>
    `A card sits in its column ${byPriority ? 'by priority, then newest' : "in the board's order"}. Left and right arrows choose ${an(noun)}.`,
  moved: (key: string, name: string) => `Moved ${key} to ${name}.`,
  movedHidden: (key: string, name: string) => `${key} moved to ${name}, hidden by the filter.`,
  stays: (key: string, name: string) => `${key} stays in ${name}.`,
  canceled: (key: string, name: string) => `Move canceled. ${key} stays in ${name}.`,
  gone: (key: string) => `${key} is no longer on the board. Move canceled.`,
};

function an(noun: string): string {
  return `${/^[aeiou]/.test(noun) ? 'an' : 'a'} ${noun}`;
}
