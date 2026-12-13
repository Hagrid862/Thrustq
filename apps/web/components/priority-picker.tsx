'use client';

import { issuePrioritySchema } from '@thrustq/shared';
import { priorityChangeText } from '../lib/issue/change-announcement';
import { useIssueMutation } from '../lib/issue/use-issue-mutation';
import { useIssue } from '../lib/store';
import type { IssuePickerProps } from './issue-picker';
import { Picker, type PickerItem } from './picker';
import { PriorityIcon, priorityNames } from './priority-icon';

/** Urgent first, No priority last (components.md). */
export const priorityItems: readonly PickerItem[] = issuePrioritySchema.options.map((priority) => ({
  value: priority,
  label: priorityNames[priority],
  leading: <PriorityIcon priority={priority} />,
}));

/**
 * The priority picker (F8, `P`): Urgent to No priority with the current one checked. Picking sets the priority at once
 * from the local copy (`issue.set_priority`, works offline) and closes.
 */
export function PriorityPicker({ issueId, trigger, open, onOpenChange, returnFocusTo }: IssuePickerProps) {
  const issue = useIssue(issueId);
  const { canEdit, mutate } = useIssueMutation();
  if (!issue) return trigger;

  const pick = (value: string | null) => {
    const priority = issuePrioritySchema.safeParse(value);
    if (!priority.success || priority.data === issue.priority) return;
    void mutate(
      'issue.set_priority',
      { issue_id: issueId, priority: priority.data },
      priorityChangeText(priority.data),
    );
  };

  return (
    <Picker
      label="Change priority"
      placeholder="Change priority…"
      items={priorityItems}
      value={issue.priority}
      onValueChange={pick}
      trigger={trigger}
      open={open}
      onOpenChange={onOpenChange}
      returnFocusTo={returnFocusTo}
      disabled={!canEdit}
    />
  );
}
