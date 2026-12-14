'use client';

import { type IssueStatus, issueStatusSchema } from '@thrustq/shared';
import { statusChangeText } from '../lib/issue/change-announcement';
import { useIssueMutation } from '../lib/issue/use-issue-mutation';
import { useIssue, WORKFLOW_STATUS_ORDER } from '../lib/store';
import type { IssuePickerProps } from './issue-picker';
import { Picker, type PickerItem } from './picker';
import { StatusIcon, statusNames } from './status-icon';

/** The six statuses in workflow order, shared with the create issue form. */
export const statusItems: readonly PickerItem[] = WORKFLOW_STATUS_ORDER.map((status) => ({
  value: status,
  label: statusNames[status],
  leading: <StatusIcon status={status} />,
}));

/**
 * The status picker (F8, `S`): the six statuses in workflow order with the current one checked, filtered by typing.
 * Picking sets the status at once from the local copy (`issue.set_status`, works offline) and closes.
 */
export function StatusPicker({ issueId, trigger, open, onOpenChange, returnFocusTo }: IssuePickerProps) {
  const issue = useIssue(issueId);
  const { canEdit, mutate } = useIssueMutation();
  if (!issue) return trigger;

  const pick = (value: string | null) => {
    const status = issueStatusSchema.safeParse(value);
    if (!status.success || status.data === issue.status) return;
    void mutate(
      'issue.set_status',
      { issue_id: issueId, status: status.data satisfies IssueStatus },
      statusChangeText(status.data),
    );
  };

  return (
    <Picker
      label="Change status"
      placeholder="Change status…"
      items={statusItems}
      value={issue.status}
      onValueChange={pick}
      trigger={trigger}
      open={open}
      onOpenChange={onOpenChange}
      returnFocusTo={returnFocusTo}
      disabled={!canEdit}
    />
  );
}
