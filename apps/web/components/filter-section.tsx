'use client';

import { IconCheck, IconChevronDown } from '@tabler/icons-react';
import { type ReactNode, type Ref, useId } from 'react';
import { cx } from '../lib/cx';
import { Icon } from './icon';

/** One checkable row of a section. */
export type FilterSectionOption = {
  value: string;
  label: string;
  /** The 16 × 16 slot before the name: a status or priority icon, a label dot, an avatar. Decorative. */
  leading?: ReactNode;
  checked: boolean;
};

type Props = {
  /** "Status". The header button's name and the group's. */
  name: string;
  /** How many values of this field are selected. Shown on the header while the section is collapsed. */
  count: number;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  options: readonly FilterSectionOption[];
  /** A value was checked or unchecked. */
  onToggle: (value: string) => void;
  /** The header button, so the panel can move focus to the first one. */
  headerRef?: Ref<HTMLButtonElement>;
};

/**
 * `filter/section` (components.md, #24): the collapsible category of the filters panel. A 30 px header (`radius/6`,
 * `type/body-medium`): name, the `badge/count` of selected values (only above zero and only while collapsed, where the
 * checkmarks aren't in view) and a chevron, down when open, right when collapsed. The header is a button with
 * `aria-expanded` (`Enter` or `Space`); the options are checkboxes (`Space`), `picker/item` rows with a checkmark,
 * which apply at once. `Tab` goes through the headers and the open options (accessibility.md, filters panel).
 * Rows are 44 px on phones.
 */
export function FilterSection({ name, count, collapsed, onToggleCollapsed, options, onToggle, headerRef }: Props) {
  const bodyId = useId();
  return (
    <section className="flex flex-col">
      <h3 className="m-0 text-body">
        <button
          ref={headerRef}
          type="button"
          aria-expanded={!collapsed}
          aria-controls={bodyId}
          onClick={onToggleCollapsed}
          className="flex h-30 w-full items-center gap-8 rounded-6 px-8 text-left text-body-medium text-text-primary outline-offset-0 transition-colors duration-(--motion-hover-out) ease-(--motion-hover-easing) hover:bg-surface-hover hover:duration-(--motion-hover-in) focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent-focus max-md:h-44"
        >
          <span className="min-w-0 flex-1 truncate">{name}</span>
          {collapsed && count > 0 && (
            <>
              <span aria-hidden className="rounded-full bg-surface-raised px-4 text-small text-text-secondary">
                {count}
              </span>
              <span className="sr-only">, {count} selected</span>
            </>
          )}
          <Icon
            as={IconChevronDown}
            size={14}
            className={cx(
              'shrink-0 text-text-tertiary transition-transform duration-(--motion-chevron) ease-(--motion-chevron-easing)',
              collapsed && '-rotate-90',
            )}
          />
        </button>
      </h3>
      {!collapsed && (
        <fieldset id={bodyId} className="m-0 flex min-w-0 flex-col border-0 p-0 pb-4">
          <legend className="sr-only">{name}</legend>
          {options.map((option) => (
            <label
              key={option.value}
              className="flex h-32 cursor-default select-none items-center gap-8 rounded-4 px-8 text-body text-text-primary transition-colors duration-(--motion-hover-out) ease-(--motion-hover-easing) hover:bg-surface-hover hover:duration-(--motion-hover-in) has-focus-visible:outline-2 has-focus-visible:-outline-offset-2 has-focus-visible:outline-accent-focus max-md:h-44"
            >
              <input
                type="checkbox"
                checked={option.checked}
                onChange={() => onToggle(option.value)}
                className="sr-only"
              />
              {option.leading && (
                <span aria-hidden className="grid size-16 shrink-0 place-items-center">
                  {option.leading}
                </span>
              )}
              <span className="min-w-0 flex-1 truncate">{option.label}</span>
              {/* Checked is the check icon in `accent/text`, never a tint alone. */}
              {option.checked && <Icon as={IconCheck} className="shrink-0 text-accent-text" />}
            </label>
          ))}
        </fieldset>
      )}
    </section>
  );
}
