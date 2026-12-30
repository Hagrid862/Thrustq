/**
 * Saved views (F19, #129): the pure part. A view stores a scope, the filters and a layout; these functions turn the
 * stored filters into the page's `IssueFilters` and back, decide which filter fields a scope honours, and check the
 * name. No React and no store, so each is tested alone.
 */
import {
  codePointLength,
  issueFilterSize,
  MAX_ISSUE_FILTER_CONDITIONS,
  MAX_ISSUE_FILTER_GROUPS,
  NAME_MAX_LENGTH,
  normalizeIssueFilter,
  type SavedViewFilters,
  type SavedViewLayout,
  type SavedViewScope,
  type SyncRow,
  storedFiltersToIssueFilter,
} from '@thrustq/shared';
import { type FilterField, type IssueFilters, restrictFilters, sameFilters } from '../filters/model';

/** The fields of #775 and the SLA (#810) every issue page honours. */
const DETAIL_FIELDS: readonly FilterField[] = ['team_status', 'estimate', 'subscriber', 'content', 'completed', 'sla'];

/** A project's list has no project or team filter: every issue is in it. */
export const PROJECT_FILTER_FIELDS: readonly FilterField[] = [
  'status',
  'priority',
  'label',
  'assignee',
  'creator',
  'cycle',
  'due_date',
  'created',
  'updated',
  'milestone',
  'parent',
  'relation',
  ...DETAIL_FIELDS,
];
/** A team's list spans projects, so the project filter belongs to it. */
export const TEAM_FILTER_FIELDS: readonly FilterField[] = [
  'status',
  'priority',
  'label',
  'assignee',
  'creator',
  'project',
  'cycle',
  'due_date',
  'created',
  'updated',
  'milestone',
  'parent',
  'relation',
  ...DETAIL_FIELDS,
];
/** The assignee is always the person, so My issues has no assignee filter. It spans teams, so it has a team filter. */
export const MY_ISSUES_FILTER_FIELDS: readonly FilterField[] = [
  'status',
  'priority',
  'label',
  'creator',
  'project',
  'cycle',
  'due_date',
  'created',
  'updated',
  'team',
  'milestone',
  'parent',
  'relation',
  ...DETAIL_FIELDS,
];
/**
 * A cycle's page lists one cycle's issues, so a cycle filter would only narrow it to nothing or to everything: it has
 * the team's filters without it. It has no "Save view" (cycles.md, open point 26), so no saved view reads this list.
 */
export const CYCLE_PAGE_FILTER_FIELDS: readonly FilterField[] = TEAM_FILTER_FIELDS.filter((field) => field !== 'cycle');

/** The filter fields the page of a scope honours: what a saved view of that scope can store and show. */
export function filterFieldsOf(scope: SavedViewScope): readonly FilterField[] {
  switch (scope) {
    case 'project':
      return PROJECT_FILTER_FIELDS;
    case 'team':
      return TEAM_FILTER_FIELDS;
    case 'my_issues':
      return MY_ISSUES_FILTER_FIELDS;
  }
}

/** What a view is a view of: the scope and the project or team it names. Sent with `saved_view.create`. */
export type SavedViewTarget =
  | { scope: 'project'; projectId: string }
  | { scope: 'team'; teamId: string }
  | { scope: 'my_issues' };

/** The target a stored view names, or `null` for a project or team view whose row has no id (the server never writes one). */
export function targetOf(
  view: Pick<SyncRow<'saved_view'>, 'scope' | 'project_id' | 'team_id'>,
): SavedViewTarget | null {
  if (view.scope === 'project') return view.project_id ? { scope: 'project', projectId: view.project_id } : null;
  if (view.scope === 'team') return view.team_id ? { scope: 'team', teamId: view.team_id } : null;
  return { scope: 'my_issues' };
}

/**
 * The filters as stored (`saved_view.filters`). Writing is always the v2 filter (#420): `match` and the conditions, in
 * canonical form. A view saved before that has the MVP shape in the row until it is updated; `fromStoredFilters` reads it.
 */
export function toStoredFilters(filters: IssueFilters): SavedViewFilters {
  return normalizeIssueFilter(filters);
}

/**
 * Why a view can't hold these filters, or `undefined` when it can. The groups dialog stops at the limits, but the
 * panel's sections and an address can go past them: the list is filtered all the same, a view refuses it.
 */
export function viewFiltersMessage(filters: IssueFilters): string | undefined {
  const size = issueFilterSize(normalizeIssueFilter(filters));
  if (size.conditions <= MAX_ISSUE_FILTER_CONDITIONS && size.groups <= MAX_ISSUE_FILTER_GROUPS) return undefined;
  return `A view holds up to ${MAX_ISSUE_FILTER_CONDITIONS} conditions and ${MAX_ISSUE_FILTER_GROUPS} groups. Remove some to save it.`;
}

/**
 * The stored filters (either shape) as the page's filters, in canonical order, limited to the `fields` the page honours.
 * An MVP view reads as `match: all` with `is any of`, so nothing saved before v2 changes what it shows.
 */
export function fromStoredFilters(stored: SavedViewFilters, fields: readonly FilterField[]): IssueFilters {
  return restrictFilters(storedFiltersToIssueFilter(stored), fields);
}

/** Whether the filters and the layout on screen are not the ones the view stores: "Update view" shows. */
export function isChanged(
  view: Pick<SyncRow<'saved_view'>, 'filters' | 'layout' | 'scope'>,
  filters: IssueFilters,
  layout: SavedViewLayout,
): boolean {
  return layout !== view.layout || !sameFilters(fromStoredFilters(view.filters, filterFieldsOf(view.scope)), filters);
}

/** What a view's name must be: 1 to 80 characters after trimming (data model). `undefined` when it is fine. */
export function viewNameMessage(name: string): string | undefined {
  // Code points, like the server's name check: 80 emoji are 80, not 160.
  const length = codePointLength(name.trim());
  if (length === 0) return 'Name the view.';
  if (length > NAME_MAX_LENGTH) return `Use ${NAME_MAX_LENGTH} characters or fewer.`;
  return undefined;
}

/**
 * The team a view can be shared with (P5): the team of a team view, or of its project's, as far as the local copy knows.
 * `null` for My issues and for a project that isn't in the copy. The server decides; this is only whether to offer it.
 */
export function shareableTeamId(
  view: Pick<SyncRow<'saved_view'>, 'scope' | 'project_id' | 'team_id'>,
  projectTeamId: string | null,
): string | null {
  if (view.scope === 'team') return view.team_id;
  if (view.scope === 'project') return projectTeamId;
  return null;
}

/** The name of a copy, "Urgent bugs (copy)", cut so that it still fits a view's name. */
export function copyName(name: string): string {
  const suffix = ' (copy)';
  return `${[...name]
    .slice(0, NAME_MAX_LENGTH - suffix.length)
    .join('')
    .trimEnd()}${suffix}`;
}
