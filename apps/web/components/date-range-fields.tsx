'use client';

import { dateSchema, type IssueFilterDateRange } from '@thrustq/shared';
import { useEffect, useState } from 'react';
import { cx } from '../lib/cx';
import { textControlEdge } from './text-input';

type Props = {
  /** "Due date": the fields are named "Due date from" and "Due date to". */
  name: string;
  value: IssueFilterDateRange | undefined;
  /** A whole range was typed or picked, or both ends were cleared (`undefined`). */
  onChange: (range: IssueFilterDateRange | undefined) => void;
};

/** A date that is whole: a browser fires a change for each digit typed into the year (`0002`, `0020`, `2027`). */
const isWhole = (text: string) => Number(text.slice(0, 4)) >= 1000 && dateSchema.safeParse(text).success;

/**
 * The custom range of a date filter (#706): "From" and "To", the browser's date inputs, either one may be left empty.
 * A change applies as soon as what is typed makes a range; an end before its start is said and not applied.
 */
export function DateRangeFields({ name, value, onChange }: Props) {
  const [from, setFrom] = useState(value?.from ?? '');
  const [to, setTo] = useState(value?.to ?? '');

  // Follow the filter when it changes from outside: a chip removed, "Clear filters", the back button.
  useEffect(() => {
    setFrom(value?.from ?? '');
    setTo(value?.to ?? '');
  }, [value?.from, value?.to]);

  const backwards = from !== '' && to !== '' && isWhole(from) && isWhole(to) && to < from;

  const change = (nextFrom: string, nextTo: string) => {
    setFrom(nextFrom);
    setTo(nextTo);
    const whole = (text: string) => text === '' || isWhole(text);
    if (!whole(nextFrom) || !whole(nextTo)) return;
    if (nextFrom === '' && nextTo === '') {
      if (value) onChange(undefined);
      return;
    }
    if (nextFrom !== '' && nextTo !== '' && nextTo < nextFrom) return;
    if (nextFrom === (value?.from ?? '') && nextTo === (value?.to ?? '')) return;
    onChange({ from: nextFrom || null, to: nextTo || null });
  };

  const field = (label: string, text: string, onText: (next: string) => void) => (
    <label className="flex min-h-36 items-center gap-8 px-8 text-body text-text-secondary max-md:h-44">
      <span className="w-32 shrink-0">{label}</span>
      <input
        type="date"
        aria-label={`${name} ${label.toLowerCase()}`}
        aria-invalid={backwards || undefined}
        value={text}
        onChange={(event) => onText(event.currentTarget.value)}
        className={cx(
          'h-menu-item min-w-0 flex-1 px-8 max-md:h-44',
          textControlEdge,
          text ? 'text-text-primary' : 'text-text-tertiary',
        )}
      />
    </label>
  );

  return (
    <div className="flex flex-col pt-2">
      {field('From', from, (next) => change(next, to))}
      {field('To', to, (next) => change(from, next))}
      {backwards && <p className="m-0 px-8 py-4 text-small text-danger-text">“To” is before “From”.</p>}
    </div>
  );
}
