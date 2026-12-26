'use client';

/**
 * The due date as a list to pick from (#702): the app's date picker (`date-picker`) with "No due date". The same rows in
 * the issue's properties, a list row, the create form and the command menu.
 */
import { IconCalendarOff } from '@tabler/icons-react';
import type { ReactElement } from 'react';
import { dueLabel } from '../lib/board/format-due';
import type { Command, CommandRunContext, CommandStep } from '../lib/command-menu/commands';
import { dueDateChangeText } from '../lib/issue/due-date';
import { useIssueEditing } from '../lib/issue/use-archived';
import { useIssue } from '../lib/store';
import {
  DATE_PLACEHOLDER,
  DateChoice,
  dateOfValue,
  dateRows,
  dateSections,
  NO_DATE_VALUE,
  searchDates,
} from './date-picker';
import { Icon } from './icon';
import type { IssuePickerProps } from './issue-picker';
import type { PickerItem, PickerSection } from './picker';

export { useToday } from './date-picker';

/** The value of the "No due date" row. Every other value is a date. */
export const NO_DUE_DATE_VALUE = NO_DATE_VALUE;

export const DUE_DATE_PLACEHOLDER = DATE_PLACEHOLDER;

const rules = { clearLabel: 'No due date' } as const;

const noDate: PickerItem = {
  value: NO_DUE_DATE_VALUE,
  label: rules.clearLabel,
  leading: <Icon as={IconCalendarOff} />,
};

/** "No due date", then the dates. */
export function dueDateSections(today: string, current: string | null | undefined): PickerSection[] {
  return dateSections(today, current, rules);
}

/** The rows a typed query leaves: the date it names first, then the ready-made ones it matches. */
export function searchDueDates(today: string, current: string | null | undefined, query: string): PickerItem[] {
  return searchDates(today, current, query, rules);
}

/** The date a picked row means: `null` for none. */
export const dueDateOfValue = dateOfValue;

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
    commands: [noDate, ...dateRows(today, current)].map(command),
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
export function DueDateChoice(props: ChoiceProps) {
  return <DateChoice {...props} {...rules} />;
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
