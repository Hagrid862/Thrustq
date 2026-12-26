'use client';

/**
 * The app's one date field: every date is picked from the same `Picker` the due date has, with ready-made days and
 * whatever date is typed ("fri", "dec 31", "in 2 weeks"), and reads the same way everywhere (`dueLabel`). The browser's
 * own date input is not used.
 */
import { IconCalendar, IconCalendarOff } from '@tabler/icons-react';
import { type ReactElement, type Ref, useCallback, useMemo } from 'react';
import { dueLabel } from '../lib/board/format-due';
import { cx } from '../lib/cx';
import { fold } from '../lib/fold';
import { type DateDirection, dueDatePresets, localDay, parseDueDate, pastDatePresets } from '../lib/issue/due-date';
import { useNow } from '../lib/issue/use-now';
import { useFieldControl } from './field';
import { Icon } from './icon';
import type { IssuePickerProps } from './issue-picker';
import { Picker, type PickerItem, type PickerSection } from './picker';
import { textControlEdge } from './text-input';

/** The value of the row that takes the date off. Every other value is a date. */
export const NO_DATE_VALUE = 'none';

export const DATE_PLACEHOLDER = 'Type a date: fri, dec 31…';
const PAST_DATE_PLACEHOLDER = 'Type a date: yesterday, dec 1…';

/** The person's own day, redrawn as it turns. */
export function useToday(): string {
  return localDay(useNow());
}

export type DateRules = {
  /** `past` for a field about days gone by ("Created from"): its ready-made days and typed words look back. */
  direction?: DateDirection;
  /** The first and the last day that can be picked, `YYYY-MM-DD`. */
  min?: string;
  max?: string;
  /** The row that takes the date off ("No target date"). Without it the date can't be emptied. */
  clearLabel?: string;
};

const within = (date: string, { min, max }: DateRules) =>
  (min === undefined || date >= min) && (max === undefined || date <= max);

const row = (date: string, label: string): PickerItem => ({
  value: date,
  label,
  keywords: [date, dueLabel(date)],
  leading: <Icon as={IconCalendar} />,
});

const noDate = (label: string): PickerItem => ({
  value: NO_DATE_VALUE,
  label,
  leading: <Icon as={IconCalendarOff} />,
});

/** The ready-made rows. A date the field has that is none of them leads, so it can be seen checked. */
export function dateRows(today: string, current: string | null | undefined, rules: DateRules = {}): PickerItem[] {
  const presets = (rules.direction === 'past' ? pastDatePresets(today) : dueDatePresets(today)).filter(({ date }) =>
    within(date, rules),
  );
  const rows = presets.map(({ date, label }) => row(date, `${label} · ${dueLabel(date)}`));
  return current && !presets.some((preset) => preset.date === current)
    ? [row(current, dueLabel(current)), ...rows]
    : rows;
}

/** The row that takes the date off, where there is one, then the dates. */
export function dateSections(
  today: string,
  current: string | null | undefined,
  rules: DateRules = {},
): PickerSection[] {
  const dates = { id: 'dates', items: dateRows(today, current, rules) };
  return rules.clearLabel ? [{ id: 'none', items: [noDate(rules.clearLabel)] }, dates] : [dates];
}

/** The rows a typed query leaves: the date it names first, then the ready-made ones it matches. */
export function searchDates(
  today: string,
  current: string | null | undefined,
  query: string,
  rules: DateRules = {},
): PickerItem[] {
  const parsed = parseDueDate(query, today, rules.direction);
  const named = parsed !== null && within(parsed, rules) ? parsed : null;
  const needle = fold(query);
  const rows = [...(rules.clearLabel ? [noDate(rules.clearLabel)] : []), ...dateRows(today, current, rules)];
  const matching = rows.filter(
    (item) =>
      item.value !== named && [item.label, ...(item.keywords ?? [])].some((text) => fold(text).includes(needle)),
  );
  return named ? [row(named, dueLabel(named)), ...matching] : matching;
}

/** The date a picked row means: `null` for none. */
export const dateOfValue = (value: string) => (value === NO_DATE_VALUE ? null : value);

type ChoiceProps = DateRules & {
  /** The accessible name of the picker ("Set due date"). */
  label: string;
  /** The chosen date, `null` for none, `undefined` when several things differ. */
  value: string | null | undefined;
  onPick: (date: string | null) => void;
  trigger: ReactElement;
  disabled?: boolean;
} & Pick<IssuePickerProps, 'open' | 'onOpenChange' | 'returnFocusTo'>;

/** The picker itself, opened by whatever trigger the screen draws: a property row, a chip, a field. */
export function DateChoice({ label, value, onPick, direction, min, max, clearLabel, ...rest }: ChoiceProps) {
  const today = useToday();
  const sections = useMemo(
    () => dateSections(today, value, { direction, min, max, clearLabel }),
    [today, value, direction, min, max, clearLabel],
  );
  const search = useCallback(
    (query: string) => searchDates(today, value, query, { direction, min, max, clearLabel }),
    [today, value, direction, min, max, clearLabel],
  );
  return (
    <Picker
      label={label}
      placeholder={direction === 'past' ? PAST_DATE_PLACEHOLDER : DATE_PLACEHOLDER}
      items={sections}
      search={search}
      value={value === undefined ? null : (value ?? NO_DATE_VALUE)}
      onValueChange={(picked) => {
        if (picked !== null) onPick(dateOfValue(picked));
      }}
      {...rest}
    />
  );
}

type FieldProps = DateRules & {
  /** What the date is ("Target date"): the button's name says it with the date. */
  label: string;
  value: string | null;
  onChange: (date: string | null) => void;
  disabled?: boolean;
  /** Shown, and said, while there is no date. */
  empty?: string;
  invalid?: boolean;
  /** The button, for a form that focuses it. */
  ref?: Ref<HTMLButtonElement>;
  className?: string;
};

/** A button drawn as a field, for a value that is picked rather than typed. */
export const fieldButtonClass = cx(
  'flex h-input min-w-0 cursor-pointer items-center gap-8 px-8 text-left max-md:h-44',
  textControlEdge,
  'enabled:not-aria-invalid:hover:border-b-text-tertiary aria-invalid:border-danger-text',
  'disabled:cursor-default disabled:border-b-border-default disabled:text-text-disabled',
);

/** A date in a form: drawn as a field, it opens the date picker. Inside a `Field` it takes the label and the message. */
export function DateInput({
  label,
  value,
  onChange,
  disabled,
  empty = 'No date',
  invalid,
  ref,
  className,
  ...rules
}: FieldProps) {
  const control = useFieldControl<{ id?: string; disabled?: boolean; 'aria-invalid'?: boolean }>({
    disabled,
    'aria-invalid': invalid || undefined,
  });
  const text = value ? dueLabel(value) : empty;
  return (
    <DateChoice
      {...rules}
      label={label}
      value={value}
      onPick={onChange}
      disabled={control.disabled}
      trigger={
        <button
          ref={ref}
          type="button"
          {...control}
          aria-label={`${label}: ${text}`}
          className={cx(fieldButtonClass, className)}
        >
          <Icon as={IconCalendar} className="shrink-0 text-text-secondary" />
          <span className={cx('truncate', !value && 'text-text-tertiary')}>{text}</span>
        </button>
      }
    />
  );
}
