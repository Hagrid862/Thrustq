/**
 * The display options of one list or board (#694): what a grouping, a property or an empty group means on the page
 * that shows it. The stored shape is `displayOptionsSchema` of `@thrustq/shared`; everything here is pure.
 */
import {
  DISPLAY_GROUPINGS,
  DISPLAY_PROPERTIES,
  type DisplayGrouping,
  type DisplayOptions,
  type DisplayProperty,
  displayOptionsSchema,
} from '@thrustq/shared';
import type { IssueScope } from '../store';

/** What a page lists: a project's issues, a team's, a cycle's, or the person's own (My issues). */
export type ScopeKind = 'project' | 'team' | 'cycle' | 'mine';

export type DisplayLayout = 'list' | 'board';

export function scopeKindOf(scope: IssueScope): ScopeKind {
  if ('projectId' in scope) return 'project';
  if ('cycleId' in scope) return 'cycle';
  return 'teamId' in scope ? 'team' : 'mine';
}

/** A grouping that would make one group of everything on this page. */
const POINTLESS: Readonly<Record<ScopeKind, DisplayGrouping | null>> = {
  project: 'project',
  cycle: 'cycle',
  mine: 'assignee',
  team: null,
};

/** The groupings a page offers. A board has columns, so it has no "No grouping". */
export function groupingsFor(kind: ScopeKind, layout: DisplayLayout): DisplayGrouping[] {
  return DISPLAY_GROUPINGS.filter(
    (grouping) => grouping !== POINTLESS[kind] && (layout === 'list' || grouping !== 'none'),
  );
}

/** The grouping used: the chosen one where the page offers it, else by status (a saved view can carry any of them). */
export function effectiveGrouping(grouping: DisplayGrouping, kind: ScopeKind, layout: DisplayLayout): DisplayGrouping {
  return groupingsFor(kind, layout).includes(grouping) ? grouping : 'status';
}

/**
 * Whether empty groups and columns show. Left alone, the fixed sets (statuses, priorities) show all of theirs, and
 * people, projects, labels and cycles only those with issues: a workspace can have hundreds of labels. A cycle's list
 * leaves them out too: a cycle holds few issues, and a band for every status is most of the page. Its board keeps the
 * columns, to drop a card into.
 */
export function showsEmptyGroups(
  options: DisplayOptions,
  grouping: DisplayGrouping,
  page: { kind: ScopeKind; layout: DisplayLayout },
): boolean {
  if (options.show_empty_groups !== null) return options.show_empty_groups;
  if (page.kind === 'cycle' && page.layout === 'list') return false;
  return grouping === 'status' || grouping === 'priority';
}

/** The names the display menu and the screen readers use. */
export const GROUPING_NAMES: Readonly<Record<DisplayGrouping, string>> = {
  status: 'Status',
  assignee: 'Assignee',
  priority: 'Priority',
  project: 'Project',
  label: 'Label',
  cycle: 'Cycle',
  estimate: 'Estimate',
  none: 'No grouping',
};

export const ORDERING_NAMES: Readonly<Record<DisplayOptions['order_by'], string>> = {
  priority: 'Priority',
  created: 'Created',
  updated: 'Updated',
  due_date: 'Due date',
  sla: 'SLA',
  title: 'Title',
  estimate: 'Estimate',
};

/** What the two directions of an ordering are called: `[reverse: false, reverse: true]`. */
export const DIRECTION_NAMES: Readonly<Record<DisplayOptions['order_by'], readonly [string, string]>> = {
  priority: ['Most urgent first', 'Least urgent first'],
  created: ['Newest first', 'Oldest first'],
  updated: ['Latest first', 'Oldest first'],
  due_date: ['Earliest first', 'Latest first'],
  sla: ['Nearest deadline first', 'Furthest deadline first'],
  title: ['A to Z', 'Z to A'],
  estimate: ['Largest first', 'Smallest first'],
};

export const PROPERTY_NAMES: Readonly<Record<DisplayProperty, string>> = {
  priority: 'Priority',
  id: 'ID',
  status: 'Status',
  assignee: 'Assignee',
  labels: 'Labels',
  project: 'Project',
  cycle: 'Cycle',
  due_date: 'Due date',
  estimate: 'Estimate',
  sub_issues: 'Sub-issues',
  comments: 'Comments',
  created: 'Created',
  updated: 'Updated',
};

export type VisibleProperties = Readonly<Record<DisplayProperty, boolean>>;

type Page = { kind: ScopeKind; layout: DisplayLayout; grouping: DisplayGrouping };

/**
 * What a row or a card shows until the person says otherwise: what it showed before there were options. My issues shows
 * the project in the place of the assignee (F10), which is always the person; a card names its status only where the
 * column doesn't.
 */
function shownByDefault(property: DisplayProperty, { kind, layout, grouping }: Page): boolean {
  switch (property) {
    case 'priority':
    case 'id':
    case 'labels':
    // Rows and cards show a date and an estimate only where there is one (#702).
    case 'due_date':
    case 'estimate':
      return true;
    case 'status':
      return layout === 'list' || grouping !== 'status';
    case 'assignee':
      return layout === 'board' || kind !== 'mine';
    case 'project':
      return layout === 'list' && kind === 'mine';
    case 'created':
      return layout === 'list';
    case 'sub_issues':
    case 'comments':
      return layout === 'board';
    case 'cycle':
    case 'updated':
      return false;
  }
}

export function visibleProperties(options: DisplayOptions, page: Page): VisibleProperties {
  const visible = {} as Record<DisplayProperty, boolean>;
  for (const property of DISPLAY_PROPERTIES) {
    visible[property] = options.properties[property] ?? shownByDefault(property, page);
  }
  return visible;
}

/** A stored text as options, or `null` for none, broken JSON or a shape this build doesn't know. */
export function parseStoredDisplay(text: string | null): DisplayOptions | null {
  if (text === null) return null;
  try {
    const parsed = displayOptionsSchema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
