'use client';

import type { IssueFilterDateRange } from '@thrustq/shared';
import { useEffect, useState } from 'react';
import type { DateDirection } from '../lib/issue/due-date';
import { DateInput } from './date-picker';

type Props = {
  /** "Due date": the fields are named "Due date from" and "Due date to". */
  name: string;
  value: IssueFilterDateRange | undefined;
  /** A whole range was picked, or both ends were cleared (`undefined`). */
  onChange: (range: IssueFilterDateRange | undefined) => void;
  /** `past` for dates that have been ("Created", "Updated"): the ready days look back. */
  direction: DateDirection;
};

/**
 * The custom range of a date filter (#706): "From" and "To", the app's date fields, either one may be left empty. A
 * change applies as soon as it makes a range; an end before its start is said and not applied.
 */
export function DateRangeFields({ name, value, onChange, direction }: Props) {
  const [from, setFrom] = useState(value?.from ?? '');
  const [to, setTo] = useState(value?.to ?? '');

  // Follow the filter when it changes from outside: a chip removed, "Clear filters", the back button.
  useEffect(() => {
    setFrom(value?.from ?? '');
    setTo(value?.to ?? '');
  }, [value?.from, value?.to]);

  const backwards = from !== '' && to !== '' && to < from;

  const change = (nextFrom: string, nextTo: string) => {
    setFrom(nextFrom);
    setTo(nextTo);
    if (nextFrom === '' && nextTo === '') {
      if (value) onChange(undefined);
      return;
    }
    if (nextFrom !== '' && nextTo !== '' && nextTo < nextFrom) return;
    if (nextFrom === (value?.from ?? '') && nextTo === (value?.to ?? '')) return;
    onChange({ from: nextFrom || null, to: nextTo || null });
  };

  const field = (label: 'From' | 'To', text: string, onText: (next: string) => void) => (
    <div className="flex min-h-36 items-center gap-8 px-8 text-body text-text-secondary max-md:h-44">
      <span aria-hidden className="w-32 shrink-0">
        {label}
      </span>
      <DateInput
        label={`${name} ${label.toLowerCase()}`}
        empty="Any date"
        clearLabel="Any date"
        direction={direction}
        value={text || null}
        onChange={(next) => onText(next ?? '')}
        invalid={backwards}
        className="h-menu-item flex-1"
      />
    </div>
  );

  return (
    <div className="flex flex-col pt-2">
      {field('From', from, (next) => change(next, to))}
      {field('To', to, (next) => change(from, next))}
      {backwards && <p className="m-0 px-8 py-4 text-small text-danger-text">“To” is before “From”.</p>}
    </div>
  );
}
