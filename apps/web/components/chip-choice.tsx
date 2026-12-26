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
        <SelectTrigger size="compact" aria-label={`${label}: ${current}`} className="max-w-full max-md:h-44">
          {/* A phone's two columns are too narrow for both on one line: the name stands over its value there. */}
          <span className="flex min-w-0 gap-6 max-md:flex-col max-md:gap-0">
            <span className="shrink-0 text-text-tertiary max-md:truncate max-md:text-small">{label}</span>
            <span className="min-w-0 truncate">{current}</span>
          </span>
        </SelectTrigger>
      }
    />
  );
}
