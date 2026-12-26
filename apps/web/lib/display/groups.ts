/**
 * The groups of a list and the columns of a board (#694): which issues are in which, and in what order. Pure
 * selectors over the local copy. The default (by status, by priority then newest) reads the store's indexes as they
 * are; every other choice sorts them into groups here.
 */
import {
  cycleLabel,
  type DisplayGrouping,
  type DisplayOptions,
  ESTIMATE_SCALE_VALUES,
  type EstimateScale,
  type IssuePriority,
  type IssueStatus,
  isClosedStatus,
  issuePrioritySchema,
  issueStatusSchema,
  type SyncRow,
  statusOfIssue,
  utcDate,
} from '@thrustq/shared';
import { priorityNames } from '../../components/priority-icon';
import { statusNames } from '../../components/status-icon';
import { cycleStage } from '../cycle/cycles';
import type { IssueFilters } from '../filters/model';
import { sharedEstimateName } from '../issue/estimate';
import { applicableLabels } from '../issue/label-groups';
import { issueTextTest } from '../issue/search';
import { selectTeamStatuses } from '../status/team-statuses';
import {
  type IssueScope,
  LIST_STATUS_ORDER,
  listOrderOf,
  personLabel,
  type Query,
  selectCyclesOf,
  selectIssueGroups,
  selectLabels,
  selectProjectViewers,
  selectSidebarProjects,
  selectTeamMembers,
  selectVisibleTeams,
  WORKFLOW_STATUS_ORDER,
} from '../store';
import { compareIssues } from '../store/indexes';
import { type DisplayLayout, effectiveGrouping, scopeKindOf, showsEmptyGroups } from './options';

/** What a group is a group of: the grouping and the value. `null` is "none": no assignee, no label, no cycle. */
export type GroupRef = {
  grouping: DisplayGrouping;
  value: string | null;
  /**
   * The team status a status group is of (#714), on the pages of one team. `value` stays the category for the
   * category's first status, so hidden columns and closed groups keep their keys; another status goes by its id.
   */
  status?: { category: IssueStatus; id: string };
  /** The estimate scales of the page's teams: what an estimate group is named on. */
  scales?: readonly EstimateScale[];
};

/** What a new issue made in a group starts with, so that it lands there. */
export type GroupDefaults = {
  status?: IssueStatus;
  statusId?: string;
  priority?: IssuePriority;
  assigneeId?: string;
  projectId?: string;
  labelIds?: readonly string[];
  cycleId?: string;
  estimate?: number;
};

export function groupDefaults({ grouping, value, status }: GroupRef): GroupDefaults {
  if (value === null) return {};
  switch (grouping) {
    case 'status':
      return status ? { status: status.category, statusId: status.id } : { status: issueStatusSchema.parse(value) };
    case 'priority':
      return { priority: issuePrioritySchema.parse(value) };
    case 'assignee':
      return { assigneeId: value };
    case 'project':
      return { projectId: value };
    case 'label':
      return { labelIds: [value] };
    case 'cycle':
      return { cycleId: value };
    case 'estimate':
      return { estimate: Number(value) };
    case 'none':
      return {};
  }
}

export type DisplayGroup = GroupRef & {
  /** `status:done`, `assignee:<id>`, `cycle:none`; `none` for the one group of an ungrouped list. */
  key: string;
  issueIds: readonly string[];
};

export function groupKey(grouping: DisplayGrouping, value: string | null): string {
  return grouping === 'none' ? 'none' : `${grouping}:${value ?? 'none'}`;
}

/**
 * What the selection, the pickers and the DOM call one row or card. An issue is in one group, except when grouped by
 * label, where it is in the group of each of its labels and each of those is a row of its own.
 */
export function itemKey(group: Pick<DisplayGroup, 'key' | 'grouping'>, issueId: string): string {
  return group.grouping === 'label' ? `${group.key}~${issueId}` : issueId;
}

export function issueOfItemKey(key: string): string {
  return key.slice(key.lastIndexOf('~') + 1);
}

/** The issues of some rows or cards, each once, in their order. */
export function issuesOfItemKeys(keys: readonly string[]): string[] {
  return [...new Set(keys.map(issueOfItemKey))];
}

const titles = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * How two issues of one group order. Turning the direction around turns the chosen field around and nothing else: ties
 * keep their order, and an issue with no due date stays after those with one.
 */
export function compareBy(
  options: Pick<DisplayOptions, 'order_by' | 'reverse'>,
): (a: SyncRow<'issue'>, b: SyncRow<'issue'>) => number {
  const sign = options.reverse ? -1 : 1;
  const priorityRank = (issue: SyncRow<'issue'>) => issuePrioritySchema.options.indexOf(issue.priority);
  const newest = (a: SyncRow<'issue'>, b: SyncRow<'issue'>) =>
    compareText(b.created_at, a.created_at) || compareText(b.id, a.id);
  switch (options.order_by) {
    case 'priority':
      return options.reverse ? (a, b) => priorityRank(b) - priorityRank(a) || newest(a, b) : compareIssues;
    case 'created':
      return (a, b) => sign * newest(a, b);
    case 'updated':
      return (a, b) => sign * compareText(b.updated_at, a.updated_at) || newest(a, b);
    case 'due_date':
      return (a, b) => {
        if (a.due_date === b.due_date) return compareIssues(a, b);
        if (a.due_date === null) return 1;
        if (b.due_date === null) return -1;
        return sign * compareText(a.due_date, b.due_date);
      };
    case 'sla':
      // Only a running SLA has a deadline to work towards: a met or missed one orders like none (#708).
      return (a, b) => {
        const deadline = (issue: SyncRow<'issue'>) => (issue.sla_completed_at === null ? issue.sla_breaches_at : null);
        const [left, right] = [deadline(a), deadline(b)];
        if (left === right) return compareIssues(a, b);
        if (left === null) return 1;
        if (right === null) return -1;
        return sign * (Date.parse(left) - Date.parse(right)) || compareIssues(a, b);
      };
    case 'title':
      return (a, b) => sign * titles.compare(a.title, b.title) || newest(a, b);
    case 'estimate':
      return (a, b) => {
        if (a.estimate === b.estimate) return compareIssues(a, b);
        if (a.estimate === null) return 1;
        if (b.estimate === null) return -1;
        return sign * (b.estimate - a.estimate);
      };
  }
}

/** The team a page's people, projects and cycles come from, or `null` for My issues (every team of the person). */
function teamOfScope(query: Query, scope: IssueScope): string | null {
  if ('teamId' in scope) return scope.teamId;
  if ('projectId' in scope) return query.row('project', scope.projectId)?.team_id ?? null;
  if ('cycleId' in scope) return query.row('cycle', scope.cycleId)?.team_id ?? null;
  return null;
}

const scalesOf = (query: Query, teamIds: readonly string[]): EstimateScale[] =>
  teamIds.map((id) => query.row('team', id)?.estimate_scale ?? 'none');

/** Every value the page could have a group for, "none" included: what "Show empty groups" shows. */
function possibleValues(
  query: Query,
  grouping: DisplayGrouping,
  scope: IssueScope,
  userId: string,
  statuses: readonly IssueStatus[],
): (string | null)[] {
  const teamId = teamOfScope(query, scope);
  const teamIds = () => (teamId !== null ? [teamId] : selectVisibleTeams(query, userId).map((team) => team.id));
  switch (grouping) {
    case 'status':
      return [...statuses];
    case 'priority':
      return [...issuePrioritySchema.options];
    case 'assignee':
      if ('projectId' in scope) return [...selectProjectViewers(query, scope.projectId).map((user) => user.id), null];
      return [...(teamId ? selectTeamMembers(query, teamId).map((user) => user.id) : []), null];
    case 'label':
      // A label group is on no issue, so it has no group or column of its own.
      return [...applicableLabels(selectLabels(query)).map(({ label }) => label.id), null];
    case 'project':
      return teamIds().flatMap((id) => selectSidebarProjects(query, id, userId).map((project) => project.id));
    case 'cycle':
      return [...teamIds().flatMap((id) => selectCyclesOf(query, id).map((cycle) => cycle.id)), null];
    case 'estimate':
      return [
        ...new Set(
          scalesOf(query, teamIds())
            .flatMap((scale) => ESTIMATE_SCALE_VALUES[scale])
            .map(String),
        ),
        null,
      ];
    case 'none':
      return [null];
  }
}

/** The values an issue is grouped under: one, except for labels. */
function valuesOf(query: Query, grouping: DisplayGrouping, issue: SyncRow<'issue'>): (string | null)[] {
  switch (grouping) {
    case 'status':
      return [issue.status];
    case 'priority':
      return [issue.priority];
    case 'assignee':
      return [issue.assignee_id];
    case 'project':
      return [issue.project_id];
    case 'cycle':
      return [issue.cycle_id];
    case 'estimate':
      return [issue.estimate === null ? null : String(issue.estimate)];
    case 'label': {
      const labels: string[] = [];
      for (const linkId of query.ids('labelsByIssue', issue.id)) {
        const link = query.row('issue_label', linkId);
        if (link && !labels.includes(link.label_id)) labels.push(link.label_id);
      }
      return labels.length > 0 ? labels : [null];
    }
    case 'none':
      return [null];
  }
}

/** The name of a group: its header's text, the column's title and what a screen reader hears. */
export function selectGroupName(query: Query, { grouping, value, status, scales }: GroupRef): string {
  switch (grouping) {
    case 'status':
      return (
        (status && query.row('team_status', status.id)?.name) ||
        statusNames[status?.category ?? issueStatusSchema.parse(value)]
      );
    case 'priority':
      return priorityNames[issuePrioritySchema.parse(value)];
    case 'assignee': {
      if (value === null) return 'No assignee';
      const user = query.row('user', value);
      return user ? personLabel(user) : 'Unknown person';
    }
    case 'project':
      return (value && query.row('project', value)?.name) || 'Unknown project';
    case 'label': {
      if (value === null) return 'No label';
      const label = query.row('label', value);
      if (!label) return 'Unknown label';
      const group = label.parent_id ? query.row('label', label.parent_id) : undefined;
      return group ? `${group.name} / ${label.name}` : label.name;
    }
    case 'cycle': {
      if (value === null) return 'No cycle';
      const cycle = query.row('cycle', value);
      return cycle ? cycleLabel(cycle) : 'Unknown cycle';
    }
    case 'estimate':
      if (value === null) return 'No estimate';
      return sharedEstimateName(scales ?? [], Number(value));
    case 'none':
      return 'Issues';
  }
}

/** What the "+" of a group is called: "Create Todo issue", "Create issue in Ada Lovelace". */
export function createInGroupLabel(grouping: DisplayGrouping, name: string): string {
  return grouping === 'status' ? `Create ${name} issue` : `Create issue in ${name}`;
}

/** The order of the groups: statuses and priorities their own, the rest by name, with "none" last. */
function sortValues(
  query: Query,
  grouping: DisplayGrouping,
  values: (string | null)[],
  statuses: readonly IssueStatus[],
  userId: string,
): (string | null)[] {
  if (grouping === 'status') return statuses.filter((status) => values.includes(status));
  if (grouping === 'priority') return issuePrioritySchema.options.filter((priority) => values.includes(priority));
  const named = values.filter((value): value is string => value !== null);
  const name = (value: string) => selectGroupName(query, { grouping, value });
  const byName = (a: string, b: string) => titles.compare(name(a), name(b)) || compareText(a, b);
  if (grouping === 'estimate') {
    // The largest first, as the ordering has it.
    named.sort((a, b) => Number(b) - Number(a));
  } else if (grouping === 'cycle') {
    // The running cycle, then the ones to come from the nearest, then the past ones from the latest.
    const today = utcDate(new Date());
    const rank = { current: 0, upcoming: 1, past: 2 } as const;
    named.sort((a, b) => {
      const left = query.row('cycle', a);
      const right = query.row('cycle', b);
      if (!left || !right) return byName(a, b);
      const stage = cycleStage(left, today);
      const by = rank[stage] - rank[cycleStage(right, today)];
      const starts = compareText(left.starts_on, right.starts_on);
      return by || (stage === 'past' ? -starts : starts) || compareText(a, b);
    });
  } else {
    named.sort(byName);
    // The person's own group comes first.
    if (grouping === 'assignee' && named.includes(userId)) {
      named.splice(named.indexOf(userId), 1);
      named.unshift(userId);
    }
  }
  return values.includes(null) ? [...named, null] : named;
}

/**
 * The status groups of one category: one for each status of the team in it, or the category itself where the page has
 * no one team. Issues are only read when there is more than one status to tell apart.
 */
function columnsOf(
  query: Query,
  teamStatuses: readonly SyncRow<'team_status'>[],
  category: IssueStatus,
  issueIds: readonly string[],
): { key: string; value: string; status?: GroupRef['status']; issueIds: readonly string[] }[] {
  const inCategory = teamStatuses.filter((status) => status.category === category);
  if (inCategory.length === 0) return [{ key: groupKey('status', category), value: category, issueIds }];
  // `statusOfIssue` without its sort for every issue: an issue with no status of this category is in the first one.
  const first = statusOfIssue(inCategory, { status: category })?.id;
  const known = new Set(inCategory.map((status) => status.id));
  const shown = new Map(
    inCategory.length > 1
      ? issueIds.map((id) => {
          const statusId = query.row('issue', id)?.status_id;
          return [id, statusId && known.has(statusId) ? statusId : first];
        })
      : [],
  );
  // The category's own key, which saved `hidden_columns` and closed groups name, stays with its oldest status (the one
  // the team started with): a reorder must not pass it to another.
  const age = (status: SyncRow<'team_status'>) => `${status.created_at} ${status.id}`;
  const oldest = inCategory.reduce((first, status) => (age(status) < age(first) ? status : first));
  return inCategory.map((status) => {
    const value = status.id === oldest.id ? category : status.id;
    return {
      key: groupKey('status', value),
      value,
      status: { category, id: status.id },
      issueIds: inCategory.length > 1 ? issueIds.filter((id) => shown.get(id) === status.id) : issueIds,
    };
  });
}

export type DisplayGroupsInput = {
  scope: IssueScope;
  options: DisplayOptions;
  layout: DisplayLayout;
  filters?: IssueFilters;
  /** Who is looking: their own group comes first, and the teams of My issues are theirs. */
  userId: string;
  /** Whether the filters narrow the page: a filtered list hides its empty groups unless asked to show them. */
  filtered: boolean;
  /** The words of "Find in view" (#706): only the issues with them in their title or ID. */
  find?: string;
};

export function selectDisplayGroups(
  query: Query,
  { scope, options, layout, filters, userId, filtered, find = '' }: DisplayGroupsInput,
): DisplayGroup[] {
  const grouping = effectiveGrouping(options.group_by, scopeKindOf(scope), layout);
  const shown = listOrderOf(scope);
  // A team's, a project's and a cycle's triage issues are in the triage queue, not here (#708).
  const order = (layout === 'board' ? WORKFLOW_STATUS_ORDER : LIST_STATUS_ORDER).filter((status) =>
    shown.includes(status),
  );
  const statuses = options.show_completed ? order : order.filter((status) => !isClosedStatus(status));
  const filteredByStatus = selectIssueGroups(query, scope, statuses, filters);
  const found = find ? issueTextTest(query, find) : null;
  const byStatus = found
    ? filteredByStatus.map((group) => ({
        status: group.status,
        issueIds: group.issueIds.filter((id) => {
          const issue = query.row('issue', id);
          return issue !== undefined && found(issue);
        }),
      }))
    : filteredByStatus;
  const showEmpty =
    showsEmptyGroups(options, grouping, { kind: scopeKindOf(scope), layout }) &&
    !(layout === 'list' && filtered && !options.show_empty_groups);

  // The indexes are by priority then newest already: that order needs no sorting and reads no row.
  const indexOrder = options.order_by === 'priority' && !options.reverse;
  const compare = compareBy(options);
  const sorted = (ids: readonly string[]): readonly string[] =>
    ids
      .flatMap((id) => query.row('issue', id) ?? [])
      .sort(compare)
      .map((issue) => issue.id);

  if (grouping === 'status') {
    const teamStatuses = selectTeamStatuses(query, teamOfScope(query, scope));
    return byStatus
      .flatMap(({ status: category, issueIds }) => {
        // Triage and Duplicate are not steps of the work: no empty group or column of theirs (#708).
        const keepsEmpty = showEmpty && category !== 'triage' && category !== 'duplicate';
        return columnsOf(query, teamStatuses, category, issueIds)
          .filter((column) => keepsEmpty || column.issueIds.length > 0)
          .map((column) => ({ ...column, grouping }));
      })
      .map((group) => ({ ...group, issueIds: indexOrder ? group.issueIds : sorted(group.issueIds) }));
  }

  const buckets = new Map<string | null, string[]>();
  for (const group of byStatus) {
    for (const id of group.issueIds) {
      const issue = query.row('issue', id);
      if (!issue) continue;
      for (const value of valuesOf(query, grouping, issue)) {
        const bucket = buckets.get(value);
        if (bucket) bucket.push(id);
        else buckets.set(value, [id]);
      }
    }
  }
  if (grouping === 'none') {
    return [{ key: 'none', grouping, value: null, issueIds: sorted(buckets.get(null) ?? []) }];
  }
  if (showEmpty) {
    for (const value of possibleValues(query, grouping, scope, userId, statuses)) {
      if (!buckets.has(value)) buckets.set(value, []);
    }
  }
  const teamId = teamOfScope(query, scope);
  const scales =
    grouping === 'estimate'
      ? scalesOf(query, teamId !== null ? [teamId] : selectVisibleTeams(query, userId).map((team) => team.id))
      : undefined;
  return sortValues(query, grouping, [...buckets.keys()], statuses, userId).map((value) => ({
    key: groupKey(grouping, value),
    grouping,
    value,
    ...(scales && { scales }),
    issueIds: sorted(buckets.get(value) ?? []),
  }));
}
