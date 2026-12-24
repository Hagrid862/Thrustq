import {
  type FilterableIssue,
  type IssueFilterContext,
  type IssueFilterRelationValue,
  type IssueRelationType,
  type IssueStatus,
  isClosedStatus,
  issueFilterClock,
  issueFilterConditions,
  isTimeZone,
  localDate,
} from '@thrustq/shared';
import { useSyncExternalStore } from 'react';
import { selectSubscribed } from '../notification/subscription';
import type { Query } from '../store';
import type { IssueFilters } from './model';

/**
 * "Now", the person's time zone and the cycles' dates, for the date and cycle conditions of a filter (#433).
 *
 * The time zone is the browser's: "overdue" and "due this week" read the calendar the person lives by (their due date is
 * a plain date, with no zone). The last 24 hours, 7 days and 30 days are instants, and a cycle runs on whole days in UTC
 * (P1) whatever the zone, so neither depends on it.
 */

let browserZone: string | undefined;

/** The IANA name of the browser's time zone; UTC where it has none or one `Intl` can't read back. Read once. */
export function browserTimeZone(): string {
  if (browserZone === undefined) {
    try {
      const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      browserZone = zone && isTimeZone(zone) ? zone : 'UTC';
    } catch {
      browserZone = 'UTC';
    }
  }
  return browserZone;
}

const isOpen = (status: IssueStatus | undefined) => status !== undefined && !isClosedStatus(status);

/**
 * Whether the issue has the relation (P15, #706), reading the links it has. The issue on the other end must be in the
 * copy, which holds what the person can see, as for the "blocked" mark.
 */
function hasRelation(query: Query, issue: FilterableIssue, relation: IssueFilterRelationValue): boolean {
  const { id } = issue;
  if (id === undefined) return false;
  const linked = (index: 'relationsByIssue' | 'relationsByRelated', type: IssueRelationType, openOnly = false) =>
    query.ids(index, id).some((relationId) => {
      const row = query.row('issue_relation', relationId);
      if (row?.type !== type) return false;
      const other = query.row('issue', index === 'relationsByIssue' ? row.related_issue_id : row.issue_id);
      return other !== undefined && (!openOnly || isOpen(other.status));
    });
  switch (relation) {
    case 'blocked':
      return linked('relationsByRelated', 'blocks', true);
    case 'blocking':
      return isOpen(issue.status) && linked('relationsByIssue', 'blocks', true);
    case 'related':
      return linked('relationsByIssue', 'related') || linked('relationsByRelated', 'related');
    case 'duplicate':
      return linked('relationsByIssue', 'duplicate_of');
    case 'has_sub_issues':
      return query.ids('issuesByParent', id).length > 0;
  }
}

/** Whether the person whose copy this is follows the issue (the rule of the subscribe button). */
function isSubscribed(query: Query, issue: FilterableIssue): boolean {
  const viewer = query.viewerId();
  return viewer !== null && issue.id !== undefined && selectSubscribed(query, viewer, issue.id);
}

/**
 * The context of a selector run. A cycle's dates are read from the copy through `query.row`, so the result is computed
 * again when a cycle changes, and only for a cycle an issue of the list is in (the predicate reads each once).
 */
export function filterContext(
  query: Query,
  now: Date = new Date(),
  timeZone: string = browserTimeZone(),
): IssueFilterContext {
  return {
    clock: issueFilterClock(now, timeZone),
    cycleOf: (cycleId) => {
      const cycle = query.row('cycle', cycleId);
      return cycle ? { starts_on: cycle.starts_on, ends_on: cycle.ends_on } : undefined;
    },
    teamOf: (projectId) => query.row('project', projectId)?.team_id,
    hasRelation: (issue, relation) => hasRelation(query, issue, relation),
    isSubscribed: (issue) => isSubscribed(query, issue),
  };
}

/** Whether a condition reads the state of an SLA, which turns at a minute of its own, not on the hour. */
function readsTheMinute(filters: IssueFilters): boolean {
  return issueFilterConditions(filters).some((condition) => condition.field === 'sla' && 'values' in condition);
}

/** Whether a condition reads the clock: the dates, the cycle's `current` and `upcoming`, and the SLA's state. */
function readsTheClock(filters: IssueFilters): boolean {
  return issueFilterConditions(filters).some(
    (condition) =>
      condition.field === 'due_date' ||
      condition.field === 'created' ||
      condition.field === 'updated' ||
      condition.field === 'completed' ||
      (condition.field === 'sla' && 'values' in condition) ||
      (condition.field === 'cycle' &&
        'values' in condition &&
        condition.values.some((value) => value === 'current' || value === 'upcoming')),
  );
}

const MINUTE_MS = 60_000;
const listeners = new Set<() => void>();
let ticker: ReturnType<typeof setInterval> | undefined;

/** The text that changes when the answer to "overdue", "last 24 hours" or "current" can: the date, and the hour. */
function clockText(toTheMinute: boolean): string {
  const now = new Date();
  const hour = `${localDate(now, browserTimeZone())}T${now.getUTCHours()}`;
  return toTheMinute ? `${hour}:${now.getUTCMinutes()}` : hour;
}

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);
  // One timer for every list on the page; it only wakes the lists whose text changed (`useSyncExternalStore` compares).
  ticker ??= setInterval(() => {
    for (const listener of listeners) listener();
  }, MINUTE_MS);
  return () => {
    listeners.delete(onChange);
    if (listeners.size === 0 && ticker !== undefined) {
      clearInterval(ticker);
      ticker = undefined;
    }
  };
}

/**
 * Part of the key of a filtered selection: empty while the filters don't read the clock, so those lists never wake up,
 * and otherwise the date and the hour (the minute too for an SLA filter), so a list left open past midnight (or past the 24-hour mark of an issue) is
 * selected again. The windows drift by at most an hour, which is what "last 24 hours" means to a person reading a list.
 */
export function useFilterClockKey(filters: IssueFilters | undefined): string {
  const reads = filters !== undefined && readsTheClock(filters);
  const toTheMinute = filters !== undefined && readsTheMinute(filters);
  return useSyncExternalStore(
    subscribe,
    () => (reads ? clockText(toTheMinute) : ''),
    () => '',
  );
}
