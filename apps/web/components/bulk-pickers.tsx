'use client';

/**
 * The status, priority, assignee and labels pickers of several issues at once (bulk edit, #453, P16). They are the pickers
 * of one issue with the same rows (`statusPicker`, `priorityItems`, `assigneeSections`, `labelItems`), the same words
 * and the same keys; a pick sends the normal mutation of each issue as one step (`useBulkChange`). What differs from
 * one issue: the check shows what every selected issue has (nothing when they differ), an issue that already has the
 * value is left alone, the assignees offered are those who can see every project of the selection, and a label goes on
 * every issue that lacks it, or off all of them when they all have it. "Create label" is not offered.
 */
import { issuePrioritySchema, type SyncRow } from '@thrustq/shared';
import { useEffect, useMemo } from 'react';
import { dueLabel } from '../lib/board/format-due';
import {
  assigneeRequests,
  bulkAnnouncement,
  commonValue,
  dueDateRequests,
  estimateRequests,
  issuesText,
  labelOnAll,
  labelRequests,
  priorityRequests,
  statusRequests,
} from '../lib/issue/bulk';
import { assigneeChangeText, priorityChangeText, statusChangeText } from '../lib/issue/change-announcement';
import { dueDateChangeText } from '../lib/issue/due-date';
import { estimateChangeText } from '../lib/issue/estimate';
import { useBulkChange } from '../lib/issue/use-bulk-change';
import { useSharedEstimateScale } from '../lib/issue/use-estimate-scale';
import { useCommonTeamStatuses } from '../lib/status/use-statuses';
import { personLabel, selectIssueLabels, selectProjectViewers, useLabels, useQuery } from '../lib/store';
import { useSyncIdentity } from '../lib/sync/provider';
import { toast } from '../lib/toast';
import { assigneeOfValue, assigneeSections, NONE } from './assignee-picker';
import { DueDateChoice } from './due-date-picker';
import { EstimateChoice } from './estimate-picker';
import type { IssuePickerProps } from './issue-picker';
import { labelItems } from './labels-picker';
import { Picker } from './picker';
import { priorityItems } from './priority-picker';
import { statusPicker } from './status-picker';

type BulkPickerProps = Omit<IssuePickerProps, 'issueId'> & {
  /** The issues a pick changes, in reading order. */
  issueIds: readonly string[];
};

/** The rows of the issues, in the order given, and the ones that are gone left out. */
export function useIssues(issueIds: readonly string[]): SyncRow<'issue'>[] {
  return useQuery(`issues:${issueIds.join(',')}`, (query) => issueIds.flatMap((id) => query.row('issue', id) ?? []));
}

export function BulkStatusPicker({ issueIds, trigger, open, onOpenChange, returnFocusTo }: BulkPickerProps) {
  const issues = useIssues(issueIds);
  const { canEdit, run } = useBulkChange();
  const rows = useCommonTeamStatuses(issues);
  const { items, choiceOf } = statusPicker(rows);
  const pick = (value: string | null) => {
    const choice = choiceOf(value);
    if (!choice) return;
    void run(
      statusRequests(issues, choice.category, choice.id),
      bulkAnnouncement(statusChangeText(choice.category, choice.name), issues.length),
    );
  };
  return (
    <Picker
      label={`Change status of ${issuesText(issues.length)}`}
      placeholder="Change status…"
      items={items}
      value={commonValue(issues, (issue) => (rows.length > 0 ? issue.status_id : issue.status)) ?? null}
      onValueChange={pick}
      trigger={trigger}
      open={open}
      onOpenChange={onOpenChange}
      returnFocusTo={returnFocusTo}
      disabled={!canEdit}
    />
  );
}

export function BulkPriorityPicker({ issueIds, trigger, open, onOpenChange, returnFocusTo }: BulkPickerProps) {
  const issues = useIssues(issueIds);
  const { canEdit, run } = useBulkChange();
  const pick = (value: string | null) => {
    const priority = issuePrioritySchema.safeParse(value);
    if (!priority.success) return;
    void run(
      priorityRequests(issues, priority.data),
      bulkAnnouncement(priorityChangeText(priority.data), issues.length),
    );
  };
  return (
    <Picker
      label={`Change priority of ${issuesText(issues.length)}`}
      placeholder="Change priority…"
      items={priorityItems}
      value={commonValue(issues, (issue) => issue.priority) ?? null}
      onValueChange={pick}
      trigger={trigger}
      open={open}
      onOpenChange={onOpenChange}
      returnFocusTo={returnFocusTo}
      disabled={!canEdit}
    />
  );
}

export function BulkDueDatePicker({ issueIds, trigger, open, onOpenChange, returnFocusTo }: BulkPickerProps) {
  const issues = useIssues(issueIds);
  const { canEdit, run } = useBulkChange();
  return (
    <DueDateChoice
      label={`Set due date of ${issuesText(issues.length)}`}
      value={commonValue(issues, (issue) => issue.due_date)}
      onPick={(date) =>
        void run(
          dueDateRequests(issues, date),
          bulkAnnouncement(dueDateChangeText(date && dueLabel(date)), issues.length),
        )
      }
      trigger={trigger}
      open={open}
      onOpenChange={onOpenChange}
      returnFocusTo={returnFocusTo}
      disabled={!canEdit}
    />
  );
}

/**
 * Only while every issue's team uses the same scale; else the trigger stays a plain button, and a request to open says
 * why instead. The row's cell asks for that before anything knows the teams differ, and a popup held open from outside
 * doesn't heed a disabled trigger: it would list "No estimate" alone, and `Enter` would clear every marked issue.
 */
export function BulkEstimatePicker({ issueIds, trigger, open, onOpenChange, returnFocusTo }: BulkPickerProps) {
  const issues = useIssues(issueIds);
  const projectIds = useMemo(() => [...new Set(issues.map((issue) => issue.project_id))], [issues]);
  const scale = useSharedEstimateScale(projectIds);
  const { canEdit, run } = useBulkChange();
  const mixed = scale === 'none';
  useEffect(() => {
    if (!open || !mixed) return;
    toast('The marked issues don’t share an estimate scale.');
    onOpenChange?.(false);
    returnFocusTo?.()?.focus();
  }, [open, mixed, onOpenChange, returnFocusTo]);
  if (mixed) return trigger;
  return (
    <EstimateChoice
      label={`Set estimate of ${issuesText(issues.length)}`}
      scale={scale}
      value={commonValue(issues, (issue) => issue.estimate)}
      onPick={(estimate) =>
        void run(
          estimateRequests(issues, estimate),
          bulkAnnouncement(estimateChangeText(scale, estimate), issues.length),
        )
      }
      trigger={trigger}
      open={open}
      onOpenChange={onOpenChange}
      returnFocusTo={returnFocusTo}
      disabled={!canEdit}
    />
  );
}

/** The people who can see every project the issues are in: an assignee must see the project, or the server refuses. */
export function useCommonViewers(projectIds: readonly string[]): SyncRow<'user'>[] {
  return useQuery(`common-viewers:${projectIds.join(',')}`, (query) => {
    const [first, ...rest] = projectIds;
    if (first === undefined) return [];
    const others = rest.map((id) => new Set(selectProjectViewers(query, id).map((user) => user.id)));
    return selectProjectViewers(query, first).filter((user) => others.every((ids) => ids.has(user.id)));
  });
}

export function BulkAssigneePicker({ issueIds, trigger, open, onOpenChange, returnFocusTo }: BulkPickerProps) {
  const issues = useIssues(issueIds);
  const projectIds = useMemo(() => [...new Set(issues.map((issue) => issue.project_id))], [issues]);
  const viewers = useCommonViewers(projectIds);
  const myId = useSyncIdentity()?.userId;
  const { canEdit, run } = useBulkChange();
  const assigneeId = commonValue(issues, (issue) => issue.assignee_id);
  const sections = useMemo(
    () => assigneeSections(viewers, myId, assigneeId === undefined ? null : assigneeId),
    [viewers, myId, assigneeId],
  );
  const pick = (value: string | null) => {
    if (value === null) return;
    const next = assigneeOfValue(value, myId);
    if (next === undefined) return;
    const person = next === null ? null : viewers.find((user) => user.id === next);
    void run(
      assigneeRequests(issues, next),
      bulkAnnouncement(assigneeChangeText(person ? personLabel(person) : null), issues.length),
    );
  };
  return (
    <Picker
      label={`Assign ${issuesText(issues.length)} to`}
      placeholder="Assign to…"
      items={sections}
      // Nothing is checked while the issues have different assignees.
      value={assigneeId === undefined ? null : (assigneeId ?? NONE)}
      onValueChange={pick}
      trigger={trigger}
      open={open}
      onOpenChange={onOpenChange}
      returnFocusTo={returnFocusTo}
      disabled={!canEdit}
    />
  );
}

/** The label IDs of each issue, to know which have a label. */
export function useLabelsOf(issueIds: readonly string[]): (issueId: string) => ReadonlySet<string> {
  const byIssue = useQuery(`labels-of:${issueIds.join(',')}`, (query) =>
    Object.fromEntries(issueIds.map((id) => [id, selectIssueLabels(query, id).map((label) => label.id)])),
  );
  return useMemo(() => {
    const sets = new Map(Object.entries(byIssue).map(([id, labels]) => [id, new Set(labels)]));
    return (issueId) => sets.get(issueId) ?? new Set();
  }, [byIssue]);
}

export function BulkLabelsPicker({ issueIds, trigger, open, onOpenChange, returnFocusTo }: BulkPickerProps) {
  const issues = useIssues(issueIds);
  const labels = useLabels();
  const labelsOf = useLabelsOf(issueIds);
  const { canEdit, run } = useBulkChange();
  const items = useMemo(() => labelItems(labels), [labels]);
  // Checked: the labels every selected issue has. A label on some of them is not checked, and picking it puts it on the rest.
  const value = useMemo(
    () => labels.filter((label) => labelOnAll(issues, label.id, labelsOf)).map((label) => label.id),
    [labels, issues, labelsOf],
  );
  const change = (next: string[]) => {
    const toggled = [...next.filter((id) => !value.includes(id)), ...value.filter((id) => !next.includes(id))];
    const requests = toggled.flatMap((id) => labelRequests(issues, id, labelsOf));
    const names = toggled.flatMap((id) => labels.find((label) => label.id === id)?.name ?? []);
    const added = toggled.some((id) => !value.includes(id));
    const text =
      names.length === 1 ? `${added ? 'Added' : 'Removed'} label ${names[0]}` : `Labels changed: ${names.join(', ')}`;
    void run(requests, bulkAnnouncement(text, issues.length));
  };
  return (
    <Picker
      multiple
      label={`Add labels to ${issuesText(issues.length)}`}
      placeholder="Add labels…"
      items={items}
      value={value}
      onValueChange={change}
      trigger={trigger}
      open={open}
      onOpenChange={onOpenChange}
      returnFocusTo={returnFocusTo}
      disabled={!canEdit}
    />
  );
}
