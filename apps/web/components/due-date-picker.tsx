'use client';

/**
 * The due date as a list to pick from (#702): ready-made dates, "No due date" and whatever date is typed ("fri",
 * "dec 31", "in 2 weeks"). The same rows in a list row, the create form and the command menu. The issue view keeps the
 * browser's date input.
 */
import { IconCalendar, IconCalendarOff } from '@tabler/icons-react';
import { type ReactElement, useCallback, useMemo } from 'react';
import { dueLabel } from '../lib/board/format-due';
import type { Command, CommandRunContext, CommandStep } from '../lib/command-menu/commands';
import { fold } from '../lib/fold';
import { dueDateChangeText, dueDatePresets, localDay, parseDueDate } from '../lib/issue/due-date';
import { useIssueEditing } from '../lib/issue/use-archived';
import { useNow } from '../lib/issue/use-now';
import { useIssue } from '../lib/store';
import { Icon } from './icon';
import type { IssuePickerProps } from './issue-picker';
import { Picker, type PickerItem, type PickerSection } from './picker';

/** The value of the "No due date" row. Every other value is a date. */
export const NO_DUE_DATE_VALUE = 'none';

export const DUE_DATE_PLACEHOLDER = 'Type a date: fri, dec 31, in 2 weeks…';

/** The person's own day, redrawn as it turns. */
export function useToday(): string {
  return localDay(useNow());
}

const row = (date: string, label: string): PickerItem => ({
  value: date,
  label,
  keywords: [date, dueLabel(date)],
  leading: <Icon as={IconCalendar} />,
});

const noDate: PickerItem = { value: NO_DUE_DATE_VALUE, label: 'No due date', leading: <Icon as={IconCalendarOff} /> };

/** The ready-made rows. A date the issue has that is none of them leads, so it can be seen checked. */
function presetRows(today: string, current: string | null | undefined): PickerItem[] {
  const presets = dueDatePresets(today);
  const rows = presets.map(({ date, label }) => row(date, `${label} · ${dueLabel(date)}`));
  return current && !presets.some((preset) => preset.date === current)
    ? [row(current, dueLabel(current)), ...rows]
    : rows;
}

/** "No due date", then the dates. */
export function dueDateSections(today: string, current: string | null | undefined): PickerSection[] {
  return [
    { id: 'none', items: [noDate] },
    { id: 'dates', items: presetRows(today, current) },
  ];
}

/** The rows a typed query leaves: the date it names first, then the ready-made ones it matches. */
export function searchDueDates(today: string, current: string | null | undefined, query: string): PickerItem[] {
  const named = parseDueDate(query, today);
  const needle = fold(query);
  const matching = [noDate, ...presetRows(today, current)].filter(
    (item) =>
      item.value !== named && [item.label, ...(item.keywords ?? [])].some((text) => fold(text).includes(needle)),
  );
  return named ? [row(named, dueLabel(named)), ...matching] : matching;
}

/** The date a picked row means: `null` for none. */
export const dueDateOfValue = (value: string) => (value === NO_DUE_DATE_VALUE ? null : value);

type StepOptions = {
  /** Unique start of the commands' ids. */
  id: string;
  today: string;
  /** The date all the issues have, `null` for none, `undefined` when they differ. */
  current: string | null | undefined;
  pick: (date: string | null) => void;
};

/** The "Set due date…" step of the command menu, and the submenu of a row's context menu. */
export function dueDateStep({ id, today, current, pick }: StepOptions): CommandStep {
  const command = (item: PickerItem): Command => {
    const date = dueDateOfValue(item.value);
    const checked = current !== undefined && date === current;
    return {
      id: `${id}:${item.value}`,
      title: item.label,
      group: 'due',
      leading: <span aria-hidden>{item.leading}</span>,
      keywords: item.keywords,
      description: checked ? 'Current' : undefined,
      checked,
      run: (menu: CommandRunContext) => {
        menu.close();
        if (!checked) pick(date);
      },
    };
  };
  return {
    title: 'Due date',
    placeholder: DUE_DATE_PLACEHOLDER,
    commands: [noDate, ...presetRows(today, current)].map(command),
    search: (query) => searchDueDates(today, current, query).map(command),
  };
}

type ChoiceProps = {
  label: string;
  /** The chosen date, `null` for none, `undefined` when the issues differ. */
  value: string | null | undefined;
  onPick: (date: string | null) => void;
  trigger: ReactElement;
  disabled?: boolean;
} & Pick<IssuePickerProps, 'open' | 'onOpenChange' | 'returnFocusTo'>;

/** The picker itself, for an issue, several issues or a draft. */
export function DueDateChoice({ label, value, onPick, ...rest }: ChoiceProps) {
  const today = useToday();
  const sections = useMemo(() => dueDateSections(today, value), [today, value]);
  const search = useCallback((query: string) => searchDueDates(today, value, query), [today, value]);
  return (
    <Picker
      label={label}
      placeholder={DUE_DATE_PLACEHOLDER}
      items={sections}
      search={search}
      value={value === undefined ? null : (value ?? NO_DUE_DATE_VALUE)}
      onValueChange={(picked) => {
        if (picked !== null) onPick(dueDateOfValue(picked));
      }}
      {...rest}
    />
  );
}

/** The due date of one issue: a pick is sent at once (`issue.set_due_date`, works offline). */
export function DueDatePicker({ issueId, ...rest }: IssuePickerProps) {
  const issue = useIssue(issueId);
  const { canEdit, mutate } = useIssueEditing(issueId);
  if (!issue) return rest.trigger;
  return (
    <DueDateChoice
      label="Set due date"
      value={issue.due_date}
      onPick={(date) => {
        if (date === issue.due_date) return;
        void mutate(
          'issue.set_due_date',
          { issue_id: issueId, due_date: date },
          dueDateChangeText(date && dueLabel(date)),
        );
      }}
      disabled={!canEdit}
      {...rest}
    />
  );
}
