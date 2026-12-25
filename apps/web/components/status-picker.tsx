'use client';

import type { SyncRow } from '@thrustq/shared';
import { statusChangeText } from '../lib/issue/change-announcement';
import { useIssueEditing } from '../lib/issue/use-archived';
import {
  categoryChoices,
  choiceValue,
  isCurrentStatus,
  type StatusChoice,
  statusArgs,
  statusChoices,
} from '../lib/status/team-statuses';
import { useIssueStatus, useIssueTeamStatuses } from '../lib/status/use-statuses';
import { useIssue } from '../lib/store';
import type { IssuePickerProps } from './issue-picker';
import { Picker, type PickerItem } from './picker';
import { StatusIcon } from './status-icon';

const toItem = (choice: StatusChoice): PickerItem => ({
  value: choiceValue(choice),
  label: choice.name,
  leading: <StatusIcon status={choice.category} name={choice.name} color={choice.color} />,
});

/** The six categories in workflow order: for what is not of one team, such as a template. */
export const statusItems: readonly PickerItem[] = categoryChoices.map(toItem);

/** The rows and choices of a team's statuses, or of the six categories where they aren't known. */
export function statusPicker(rows: readonly SyncRow<'team_status'>[]) {
  const choices = statusChoices(rows);
  return {
    items: rows.length > 0 ? choices.map(toItem) : statusItems,
    choiceOf: (value: string | null): StatusChoice | undefined =>
      choices.find((choice) => choiceValue(choice) === value),
  };
}

/**
 * The status picker (F8, `S`): the statuses of the issue's team in workflow order (#714) with the current one checked,
 * filtered by typing. Picking sets the status at once from the local copy (`issue.set_status`, works offline) and
 * closes.
 */
export function StatusPicker({ issueId, trigger, open, onOpenChange, returnFocusTo }: IssuePickerProps) {
  const issue = useIssue(issueId);
  const { canEdit, mutate } = useIssueEditing(issueId);
  const rows = useIssueTeamStatuses(issue);
  const current = useIssueStatus(issue).row;
  if (!issue) return trigger;
  const { items, choiceOf } = statusPicker(rows);

  const pick = (value: string | null) => {
    const choice = choiceOf(value);
    if (!choice || isCurrentStatus(choice, issue, current)) return;
    void mutate(
      'issue.set_status',
      { issue_id: issueId, ...statusArgs(choice) },
      statusChangeText(choice.category, choice.name),
    );
  };

  return (
    <Picker
      label="Change status"
      placeholder="Change status…"
      items={items}
      value={current?.id ?? issue.status}
      onValueChange={pick}
      trigger={trigger}
      open={open}
      onOpenChange={onOpenChange}
      returnFocusTo={returnFocusTo}
      disabled={!canEdit}
    />
  );
}
