'use client';

import { DropdownMenu, type MenuItems, type MenuSection } from './menu';
import { SelectTrigger } from './select';

/** The values to choose from, as one list or under headings. */
export type ChipOptions<T extends string> = readonly (readonly [T, string])[];
export type ChipGroup<T extends string> = { id: string; label?: string; options: ChipOptions<T> };

type Props<T extends string> = {
  label: string;
  value: T;
  onChange: (value: T) => void;
} & ({ options: ChipOptions<T>; groups?: never } | { groups: readonly ChipGroup<T>[]; options?: never });

/**
 * One choice of a chart, "Slice by Status": the compact value trigger with its name inside, opening a menu of the
 * values. A row of them stands where a form of selects would.
 */
export function ChipChoice<T extends string>({ label, value, onChange, options, groups }: Props<T>) {
  const sections: readonly ChipGroup<T>[] = groups ?? [{ id: label, options }];
  const current = sections.flatMap((section) => section.options).find(([option]) => option === value)?.[1] ?? '';
  const items: MenuItems = sections
    .filter((section) => section.options.length > 0)
    .map(
      (section): MenuSection => ({
        id: section.id,
        label: section.label,
        items: section.options.map(([option, name]) => ({
          id: option || 'none',
          label: name,
          checked: option === value,
          exclusive: true,
          onSelect: () => onChange(option),
        })),
      }),
    );

  return (
    <DropdownMenu
      label={label}
      align="start"
      items={items}
      trigger={
        <SelectTrigger size="compact" caption={label} aria-label={`${label}: ${current}`} className="max-w-full">
          {current}
        </SelectTrigger>
      }
    />
  );
}
