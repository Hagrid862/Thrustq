'use client';

import { DatePicker, type DatePickerProps } from '@lurtia/lurt';
import { useFieldControl } from './field';

type Props = Pick<
  DatePickerProps,
  'value' | 'onValueChange' | 'min' | 'ref' | 'aria-label' | 'id' | 'disabled' | 'aria-describedby' | 'aria-invalid'
>;

/**
 * A day, typed ("December 31, 2026") or picked from a calendar: Lurt's `DatePicker` in the app's language. Label it
 * with `Field`, or with `aria-label` where there is no room for one.
 */
export function DateInput(props: Props) {
  return <DatePicker locale="en-US" size="md" {...useFieldControl(props)} />;
}
