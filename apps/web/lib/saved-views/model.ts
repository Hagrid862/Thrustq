/**
 * Saved views (F19, #129): the pure part. A view stores a scope, the filters and a layout; these functions turn the
 * stored filters into the page's `IssueFilters` and back, decide which filter fields a scope honours, and check the
 * name. No React and no store, so each is tested alone.
 */
import {
  codePointLength,
  NAME_MAX_LENGTH,
  type SavedViewFilters,
  type SavedViewLayout,
  type SavedViewScope,
  type SyncRow,
} from '@thrustq/shared';
import {
  EMPTY_FILTERS,
  type FilterField,
  type IssueFilters,
  NO_ASSIGNEE,
  sameFilters,
  setFilterValues,
} from '../filters/model';

/** A project's list has no project filter: every issue is in it. */
export const PROJECT_FILTER_FIELDS: readonly FilterField[] = ['status', 'priority', 'label', 'assignee'];
/** A team's list spans projects, so the project filter belongs to it. */
export const TEAM_FILTER_FIELDS: readonly FilterField[] = ['status', 'priority', 'label', 'assignee', 'project'];
/** The assignee is always the person, so My issues has no assignee filter. */
export const MY_ISSUES_FILTER_FIELDS: readonly FilterField[] = ['status', 'priority', 'label', 'project'];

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

/** The filters as stored (`saved_view.filters`): fields with no value are left out, "Unassigned" is `null`. */
export function toStoredFilters(filters: IssueFilters): SavedViewFilters {
  const stored: SavedViewFilters = {};
  if (filters.status.length > 0) stored.status = [...filters.status];
  if (filters.priority.length > 0) stored.priority = [...filters.priority];
  if (filters.label.length > 0) stored.label_ids = [...filters.label];
  if (filters.assignee.length > 0) {
    stored.assignee_ids = filters.assignee.map((value) => (value === NO_ASSIGNEE ? null : value));
  }
  if (filters.project.length > 0) stored.project_ids = [...filters.project];
  return stored;
}

/** The stored filters as the page's filters, in canonical order, limited to the `fields` the page honours. */
export function fromStoredFilters(stored: SavedViewFilters, fields: readonly FilterField[]): IssueFilters {
  const on = (field: FilterField) => fields.includes(field);
  let filters: IssueFilters = EMPTY_FILTERS;
  if (on('status') && stored.status) filters = setFilterValues(filters, 'status', stored.status);
  if (on('priority') && stored.priority) filters = setFilterValues(filters, 'priority', stored.priority);
  if (on('label') && stored.label_ids) filters = setFilterValues(filters, 'label', stored.label_ids);
  if (on('assignee') && stored.assignee_ids) {
    filters = setFilterValues(
      filters,
      'assignee',
      stored.assignee_ids.map((value) => value ?? NO_ASSIGNEE),
    );
  }
  if (on('project') && stored.project_ids) filters = setFilterValues(filters, 'project', stored.project_ids);
  return filters;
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
