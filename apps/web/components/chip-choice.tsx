'use client';

import { IconChevronDown } from '@tabler/icons-react';
import { cx } from '../lib/cx';
import { Icon } from './icon';
import { DropdownMenu, type MenuItems, type MenuSection } from './menu';

/** The values to choose from, as one list or under headings. */
export type ChipOptions<T extends string> = readonly (readonly [T, string])[];
export type ChipGroup<T extends string> = { id: string; label?: string; options: ChipOptions<T> };

type Props<T extends string> = {
  label: string;
  value: T;
  onChange: (value: T) => void;
} & ({ options: ChipOptions<T>; groups?: never } | { groups: readonly ChipGroup<T>[]; options?: never });

/**
 * One choice of a chart as a quiet chip, "Slice by Status", that opens a menu of the values: a row of them stands where
 * a form of selects would.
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
        <button
          type="button"
          aria-label={`${label}: ${current}`}
          className={cx(
            'touch-target relative inline-flex h-button min-w-0 max-w-full cursor-pointer select-none items-center gap-6 rounded-full border border-transparent bg-surface-chip pr-8 pl-12 text-small',
            'transition-colors duration-(--motion-hover-out) ease-(--motion-hover-easing) hover:bg-surface-chip-button-hover hover:duration-(--motion-hover-in) max-md:h-32',
          )}
        >
          <span className="shrink-0 text-text-tertiary">{label}</span>
          <span className="truncate text-small-medium text-text-primary">{current}</span>
          <Icon as={IconChevronDown} size={12} className="shrink-0 text-text-tertiary" />
        </button>
      }
    />
  );
}
