'use client';

/** A template's due date (#703), counted from the day its issue is made: a chip, with a number that can be typed. */
import { IconCalendar } from '@tabler/icons-react';
import { useCallback } from 'react';
import { Button } from './button';
import { Picker, type PickerItem } from './picker';

const NONE = 'none';
const PRESETS = [0, 1, 3, 7, 14, 30];
const MAX_DAYS = 365;

const inDays = (days: number) => (days === 0 ? 'Same day' : days === 1 ? 'In 1 day' : `In ${days} days`);
const chipText = (days: number) => (days === 0 ? 'Due same day' : days === 1 ? 'Due in 1 day' : `Due in ${days} days`);

const item = (days: number): PickerItem => ({ value: String(days), label: inDays(days), keywords: [String(days)] });

export function DueInDaysChip({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const days = value === '' ? null : Number(value);
  const presets = days === null || PRESETS.includes(days) ? PRESETS : [days, ...PRESETS];
  const items: PickerItem[] = [{ value: NONE, label: 'No due date' }, ...presets.map(item)];
  const search = useCallback((query: string): PickerItem[] => {
    const typed = /^(?:in )?(\d{1,3})(?: ?days?)?$/i.exec(query)?.[1];
    return typed !== undefined && Number(typed) <= MAX_DAYS ? [item(Number(typed))] : [];
  }, []);
  return (
    <Picker
      label="Due in days"
      placeholder="Type a number of days…"
      footnote="Counted from the day the issue is made."
      items={items}
      search={search}
      value={value === '' ? NONE : value}
      onValueChange={(next) => {
        if (next !== null) onChange(next === NONE ? '' : next);
      }}
      trigger={
        <Button size="small" icon={IconCalendar} aria-label={`Due in days: ${days ?? 'none'}`}>
          {days === null ? 'Due in days' : chipText(days)}
        </Button>
      }
    />
  );
}
