'use client';

import { IconCircle, IconCircleDashed, IconRefresh } from '@tabler/icons-react';
import { cycleLabel, type SyncRow } from '@thrustq/shared';
import { useMemo } from 'react';
import { cycleChangeText, cycleOptionLabel, cycleStage, offeredCycles, todayOf } from '../lib/cycle/cycles';
import { useIssueMutation } from '../lib/issue/use-issue-mutation';
import { useNow } from '../lib/issue/use-now';
import { useCyclesOf, useIssue, useRow } from '../lib/store';
import { Icon } from './icon';
import type { IssuePickerProps } from './issue-picker';
import { Picker, type PickerItem, type PickerSection } from './picker';

/** The value of the "No cycle" row. A cycle's ID is a UUID, so it can't clash. */
export const NO_CYCLE = 'none';

export type CycleChoices = {
  /** Whether the project's team has cycles turned on. */
  enabled: boolean;
  /** The cycles the issue can be put in, plus the one it is in already (even over), in date order. */
  cycles: readonly SyncRow<'cycle'>[];
  /** "Today" in UTC, the day cycles are told apart by. */
  today: string;
};

/**
 * The cycles a project's issues can be put in: the running and upcoming cycles of its team while the team has cycles
 * on (`offeredCycles`), and `currentCycleId` too, so an issue in an over cycle (or one of a team that has since turned
 * cycles off) still shows where it is and can leave.
 */
export function useCycleChoices(projectId: string | null | undefined, currentCycleId: string | null): CycleChoices {
  const project = useRow('project', projectId);
  const team = useRow('team', project?.team_id);
  const all = useCyclesOf(project?.team_id);
  const today = todayOf(useNow());
  const enabled = team?.cycles_enabled ?? false;
  return useMemo(() => {
    const offered = offeredCycles(all, enabled, today);
    const kept = currentCycleId ? all.find((cycle) => cycle.id === currentCycleId) : undefined;
    const cycles = kept && !offered.some((cycle) => cycle.id === kept.id) ? [kept, ...offered] : offered;
    return { enabled, cycles, today };
  }, [all, enabled, today, currentCycleId]);
}

function stageIcon(cycle: SyncRow<'cycle'>, today: string) {
  const stage = cycleStage(cycle, today);
  return <Icon as={stage === 'current' ? IconRefresh : stage === 'upcoming' ? IconCircleDashed : IconCircle} />;
}

/** The picker's rows for a cycle. Shared by the issue view, the command menu and the create issue form. */
export function cycleItems(cycles: readonly SyncRow<'cycle'>[], today: string): PickerItem[] {
  return cycles.map((cycle) => ({
    value: cycle.id,
    label: cycleOptionLabel(cycle, today),
    keywords: [cycleLabel(cycle), cycleStage(cycle, today)],
    leading: stageIcon(cycle, today),
  }));
}

/** "No cycle", then the cycles: the picker's sections (the divider follows the first row, like "Unassigned"). */
export function cycleSections(cycles: readonly SyncRow<'cycle'>[], today: string): PickerSection[] {
  return [
    { id: 'none', items: [{ value: NO_CYCLE, label: 'No cycle', leading: <Icon as={IconCircleDashed} /> }] },
    { id: 'cycles', items: cycleItems(cycles, today) },
  ];
}

/**
 * The cycle picker (#426, P2): "No cycle", then the running and upcoming cycles of the issue's team with the issue's
 * own checked. Picking sets the cycle at once (`issue.set_cycle`, works offline) and closes.
 */
export function CyclePicker({ issueId, trigger, open, onOpenChange, returnFocusTo }: IssuePickerProps) {
  const issue = useIssue(issueId);
  const { canEdit, mutate } = useIssueMutation();
  const cycleId = issue?.cycle_id ?? null;
  const { cycles, today } = useCycleChoices(issue?.project_id, cycleId);
  const sections = useMemo(() => cycleSections(cycles, today), [cycles, today]);
  if (!issue) return trigger;

  const pick = (value: string | null) => {
    if (value === null) return;
    const next = value === NO_CYCLE ? null : value;
    if (next === cycleId) return;
    const cycle = next === null ? null : cycles.find((entry) => entry.id === next);
    if (next !== null && !cycle) return;
    void mutate('issue.set_cycle', { issue_id: issueId, cycle_id: next }, cycleChangeText(cycle ?? null));
  };

  return (
    <Picker
      label="Set cycle"
      placeholder="Set cycle…"
      items={sections}
      value={cycleId ?? NO_CYCLE}
      onValueChange={pick}
      trigger={trigger}
      open={open}
      onOpenChange={onOpenChange}
      returnFocusTo={returnFocusTo}
      disabled={!canEdit}
    />
  );
}
