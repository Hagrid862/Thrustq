'use client';

import { IconCircleDashed, IconFlag } from '@tabler/icons-react';
import { useMemo } from 'react';
import { useIssueEditing } from '../lib/issue/use-archived';
import { dayLabel } from '../lib/project/overview';
import { useIssue, useMilestonesOf } from '../lib/store';
import { Icon } from './icon';
import type { IssuePickerProps } from './issue-picker';
import { Picker, type PickerSection } from './picker';

/** The value of the "No milestone" row. A milestone's ID is a UUID, so it can't clash. */
const NO_MILESTONE = 'none';

/**
 * The milestone picker (#696): "No milestone", then the milestones of the issue's project with the issue's own checked.
 * Picking sets it at once (`issue.set_milestone`, works offline) and closes.
 */
export function MilestonePicker({ issueId, trigger, open, onOpenChange, returnFocusTo }: IssuePickerProps) {
  const issue = useIssue(issueId);
  const { canEdit, mutate } = useIssueEditing(issueId);
  const milestones = useMilestonesOf(issue?.project_id);
  const sections = useMemo<PickerSection[]>(
    () => [
      { id: 'none', items: [{ value: NO_MILESTONE, label: 'No milestone', leading: <Icon as={IconCircleDashed} /> }] },
      {
        id: 'milestones',
        items: milestones.map((milestone) => ({
          value: milestone.id,
          label: milestone.name,
          keywords: [dayLabel(milestone.target_date) ?? ''],
          leading: <Icon as={IconFlag} />,
        })),
      },
    ],
    [milestones],
  );
  if (!issue) return trigger;

  const pick = (value: string | null) => {
    if (value === null) return;
    const next = value === NO_MILESTONE ? null : value;
    if (next === issue.milestone_id) return;
    const name = milestones.find((milestone) => milestone.id === next)?.name;
    if (next !== null && !name) return;
    void mutate(
      'issue.set_milestone',
      { issue_id: issueId, milestone_id: next },
      next === null ? 'Removed from its milestone' : `Added to milestone ${name}`,
    );
  };

  return (
    <Picker
      label="Set milestone"
      placeholder="Set milestone…"
      items={sections}
      value={issue.milestone_id ?? NO_MILESTONE}
      onValueChange={pick}
      trigger={trigger}
      open={open}
      onOpenChange={onOpenChange}
      returnFocusTo={returnFocusTo}
      disabled={!canEdit}
    />
  );
}
