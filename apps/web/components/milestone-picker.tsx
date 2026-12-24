'use client';

import { IconCircleDashed, IconFlag } from '@tabler/icons-react';
import type { SyncRow } from '@thrustq/shared';
import { useMemo } from 'react';
import type { Command, CommandRunContext, CommandStep } from '../lib/command-menu/commands';
import { useIssueEditing } from '../lib/issue/use-archived';
import { dayLabel } from '../lib/project/overview';
import { useIssue, useMilestonesOf } from '../lib/store';
import { Icon } from './icon';
import type { IssuePickerProps } from './issue-picker';
import { Picker, type PickerSection } from './picker';

/** The value of the "No milestone" row. A milestone's ID is a UUID, so it can't clash. */
export const NO_MILESTONE = 'none';

/** The rows of a milestone picker: "No milestone", then the project's milestones. */
export function milestoneSections(milestones: readonly SyncRow<'milestone'>[]): PickerSection[] {
  return [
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
  ];
}

/** What a toast says after a milestone was set, or taken off with `null`. */
export function milestoneChangeText(name: string | null): string {
  return name === null ? 'Removed from its milestone' : `Added to milestone ${name}`;
}

/** The "Set milestone…" step of the command menu (#775), and the submenu of a row's context menu. */
export function milestoneStep({
  id,
  milestones,
  current,
  pick,
}: {
  id: string;
  milestones: readonly SyncRow<'milestone'>[];
  /** The milestone's ID, `null` for none, `undefined` when the issues differ. */
  current: string | null | undefined;
  pick: (milestone: SyncRow<'milestone'> | null) => void;
}): CommandStep {
  const commands = milestoneSections(milestones)
    .flatMap((section) => section.items)
    .map((item): Command => {
      const milestone = milestones.find((entry) => entry.id === item.value) ?? null;
      const checked = current !== undefined && (milestone?.id ?? null) === current;
      return {
        id: `${id}:${item.value}`,
        title: item.label,
        group: 'milestones',
        leading: <span aria-hidden>{item.leading}</span>,
        keywords: item.keywords,
        description: checked ? 'Current' : undefined,
        checked,
        run: (menu: CommandRunContext) => {
          menu.close();
          if (!checked) pick(milestone);
        },
      };
    });
  return { title: 'Milestone', placeholder: 'Find a milestone…', commands };
}

/**
 * The milestone picker (#696): "No milestone", then the milestones of the issue's project with the issue's own checked.
 * Picking sets it at once (`issue.set_milestone`, works offline) and closes.
 */
export function MilestonePicker({ issueId, trigger, open, onOpenChange, returnFocusTo }: IssuePickerProps) {
  const issue = useIssue(issueId);
  const { canEdit, mutate } = useIssueEditing(issueId);
  const milestones = useMilestonesOf(issue?.project_id);
  const sections = useMemo(() => milestoneSections(milestones), [milestones]);
  if (!issue) return trigger;

  const pick = (value: string | null) => {
    if (value === null) return;
    const next = value === NO_MILESTONE ? null : value;
    if (next === issue.milestone_id) return;
    const name = milestones.find((milestone) => milestone.id === next)?.name;
    if (next !== null && !name) return;
    void mutate('issue.set_milestone', { issue_id: issueId, milestone_id: next }, milestoneChangeText(name ?? null));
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
