'use client';

import { dateSchema, type IssueFilterDateRange } from '@thrustq/shared';
import { useEffect, useState } from 'react';
import { DateInput, fromDay, toDay } from './date-input';

type Props = {
  /** "Due date": the fields are named "Due date from" and "Due date to". */
  name: string;
  value: IssueFilterDateRange | undefined;
  /** A whole range was typed or picked, or both ends were cleared (`undefined`). */
  onChange: (range: IssueFilterDateRange | undefined) => void;
};

/** A day the filter can hold: a year of four digits. */
const isWhole = (text: string) => Number(text.slice(0, 4)) >= 1000 && dateSchema.safeParse(text).success;

/**
 * The custom range of a date filter (#706): "From" and "To", either one may be left empty. A change applies as soon as
 * what is typed or picked makes a range; an end before its start is said and not applied.
 */
export function DateRangeFields({ name, value, onChange }: Props) {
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

  const field = (label: string, text: string, onText: (next: string) => void) => (
    <div className="flex items-center gap-2 text-body text-text-secondary">
      <span aria-hidden className="w-8 shrink-0">
        {label}
      </span>
      <DateInput
        size="sm"
        aria-label={`${name} ${label.toLowerCase()}`}
        aria-invalid={backwards || undefined}
        placeholder="Any day"
        value={toDay(text || null)}
        onValueChange={(day) => {
          const next = day ? fromDay(day) : '';
          onText(next === '' || isWhole(next) ? next : text);
        }}
        className="min-w-0 flex-1"
      />
    </div>
  );

  return (
    <div className="flex shrink-0 flex-col gap-1 px-2 pt-1">
      {field('From', from, (next) => change(next, to))}
      {field('To', to, (next) => change(from, next))}
      {backwards && <p className="m-0 py-1 text-small text-danger-text">“To” is before “From”.</p>}
    </div>
  );
}
