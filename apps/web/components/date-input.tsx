'use client';

import { DatePicker, type DatePickerProps, SheetOnPhonesProvider } from '@lurtia/lurt';
import { toLocalInput } from '../lib/inbox/times';
import { useFieldControl } from './field';

type Props = Pick<
  DatePickerProps,
  | 'value'
  | 'onValueChange'
  | 'min'
  | 'ref'
  | 'id'
  | 'size'
  | 'className'
  | 'placeholder'
  | 'disabled'
  | 'readOnly'
  | 'open'
  | 'onOpenChange'
  | 'onKeyDown'
  | 'aria-label'
  | 'aria-describedby'
  | 'aria-invalid'
  | 'aria-keyshortcuts'
>;

/** A stored day ("2026-12-31") as the `Date` the field takes. */
export function toDay(text: string | null): Date | null {
  const [year, month, day] = (text ?? '').split('-').map(Number);
  return year && month && day ? new Date(year, month - 1, day) : null;
}

/** The field's `Date` as a stored day. */
export const fromDay = (date: Date) => toLocalInput(date).slice(0, 10);

/**
 * A day, typed ("December 31, 2026") or picked from a calendar, which is a sheet on a phone: Lurt's `DatePicker` in the
 * app's language. Label it with `Field`, or with `aria-label` where there is no room for one.
 */
export function DateInput({ size = 'md', ...props }: Props) {
  return (
    <SheetOnPhonesProvider>
      <DatePicker locale="en-US" size={size} {...useFieldControl(props)} />
    </SheetOnPhonesProvider>
  );
}
