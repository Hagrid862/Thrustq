'use client';

/**
 * The estimate as a list to pick from (#702): the values of the team's scale and "No estimate". The same rows in a list
 * row, the issue view, the create form and the command menu.
 */
import { IconTriangle, IconTriangleOff } from '@tabler/icons-react';
import { ESTIMATE_SCALE_VALUES, type EstimateScale, estimateLabel } from '@thrustq/shared';
import { type ReactElement, useCallback, useMemo } from 'react';
import type { Command, CommandRunContext, CommandStep } from '../lib/command-menu/commands';
import { fold } from '../lib/fold';
import { estimateChangeText, estimateName } from '../lib/issue/estimate';
import { useIssueEditing } from '../lib/issue/use-archived';
import { useEstimateScale } from '../lib/issue/use-estimate-scale';
import { useIssue } from '../lib/store';
import { Icon } from './icon';
import type { IssuePickerProps } from './issue-picker';
import { Picker, type PickerItem, type PickerSection } from './picker';

/** The value of the "No estimate" row. Every other value is a number. */
export const NO_ESTIMATE_VALUE = 'none';

export const ESTIMATE_PLACEHOLDER = 'Set estimate…';

const noEstimate: PickerItem = {
  value: NO_ESTIMATE_VALUE,
  label: 'No estimate',
  leading: <Icon as={IconTriangleOff} />,
};

const row = (scale: EstimateScale, value: number): PickerItem => ({
  value: String(value),
  label: estimateName(scale, value),
  keywords: [String(value), estimateLabel(scale, value)],
  leading: <Icon as={IconTriangle} />,
});

/** The scale's rows. A value the issue has that the scale lacks leads them, so it can be seen checked. */
function valueRows(scale: EstimateScale, current: number | null | undefined): PickerItem[] {
  const values = ESTIMATE_SCALE_VALUES[scale];
  const kept = current != null && !values.includes(current) ? [current] : [];
  return [...kept, ...values].map((value) => row(scale, value));
}

export function estimateSections(scale: EstimateScale, current: number | null | undefined): PickerSection[] {
  return [
    { id: 'none', items: [noEstimate] },
    { id: 'values', items: valueRows(scale, current) },
  ];
}

/** 0: a text starts with the query, 1: a word of one does, 2: it is inside one, `null`: no match. */
function rankOf(item: PickerItem, needle: string): number | null {
  const texts = [item.label, ...(item.keywords ?? [])].map(fold);
  if (texts.some((text) => text.startsWith(needle))) return 0;
  if (texts.some((text) => text.split(' ').some((word) => word.startsWith(needle)))) return 1;
  return texts.some((text) => text.includes(needle)) ? 2 : null;
}

/**
 * What a typed query lists, best match first: "s" or "m" must pick that T-shirt size, not the letter inside
 * "No estimate", which `Enter` would otherwise take and remove the estimate.
 */
export function searchEstimates(scale: EstimateScale, current: number | null | undefined, query: string): PickerItem[] {
  const needle = fold(query);
  return [noEstimate, ...valueRows(scale, current)]
    .flatMap((item) => {
      const rank = rankOf(item, needle);
      return rank === null ? [] : [{ item, rank }];
    })
    .sort((a, b) => a.rank - b.rank)
    .map(({ item }) => item);
}

/** The estimate a picked row means: `null` for none. */
export const estimateOfValue = (value: string) => (value === NO_ESTIMATE_VALUE ? null : Number(value));

type StepOptions = {
  /** Unique start of the commands' ids. */
  id: string;
  scale: EstimateScale;
  /** The estimate all the issues have, `null` for none, `undefined` when they differ. */
  current: number | null | undefined;
  pick: (estimate: number | null) => void;
};

/** The "Set estimate…" step of the command menu, and the submenu of a row's context menu. */
export function estimateStep({ id, scale, current, pick }: StepOptions): CommandStep {
  const command = (item: PickerItem): Command => {
    const estimate = estimateOfValue(item.value);
    const checked = current !== undefined && estimate === current;
    return {
      id: `${id}:${item.value}`,
      title: item.label,
      group: 'estimate',
      leading: <span aria-hidden>{item.leading}</span>,
      keywords: item.keywords,
      description: checked ? 'Current' : undefined,
      checked,
      run: (menu: CommandRunContext) => {
        menu.close();
        if (!checked) pick(estimate);
      },
    };
  };
  return {
    title: 'Estimate',
    placeholder: ESTIMATE_PLACEHOLDER,
    commands: [noEstimate, ...valueRows(scale, current)].map(command),
  };
}

type ChoiceProps = {
  label: string;
  scale: EstimateScale;
  /** The chosen estimate, `null` for none, `undefined` when the issues differ. */
  value: number | null | undefined;
  onPick: (estimate: number | null) => void;
  trigger: ReactElement;
  disabled?: boolean;
} & Pick<IssuePickerProps, 'open' | 'onOpenChange' | 'returnFocusTo'>;

/** The picker itself, for an issue, several issues or a draft. */
export function EstimateChoice({ label, scale, value, onPick, ...rest }: ChoiceProps) {
  const sections = useMemo(() => estimateSections(scale, value), [scale, value]);
  const search = useCallback((query: string) => searchEstimates(scale, value, query), [scale, value]);
  return (
    <Picker
      label={label}
      placeholder={ESTIMATE_PLACEHOLDER}
      items={sections}
      search={search}
      value={value === undefined ? null : value === null ? NO_ESTIMATE_VALUE : String(value)}
      onValueChange={(picked) => {
        if (picked !== null) onPick(estimateOfValue(picked));
      }}
      {...rest}
    />
  );
}

/** The estimate of one issue: a pick is sent at once (`issue.set_estimate`, works offline). */
export function EstimatePicker({ issueId, ...rest }: IssuePickerProps) {
  const issue = useIssue(issueId);
  const scale = useEstimateScale(issue?.project_id);
  const { canEdit, mutate } = useIssueEditing(issueId);
  if (!issue) return rest.trigger;
  return (
    <EstimateChoice
      label="Set estimate"
      scale={scale}
      value={issue.estimate}
      onPick={(estimate) => {
        if (estimate === issue.estimate) return;
        void mutate('issue.set_estimate', { issue_id: issueId, estimate }, estimateChangeText(scale, estimate));
      }}
      disabled={!canEdit}
      {...rest}
    />
  );
}
