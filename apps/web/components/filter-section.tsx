'use client';

import { IconCheck, IconChevronDown } from '@tabler/icons-react';
import { type ReactNode, type Ref, useId } from 'react';
import { cx } from '../lib/cx';
import type { SectionOperator } from '../lib/filters/model';
import { CountBadge } from './count-badge';
import { Icon } from './icon';
import { SegmentedControl } from './segmented-control';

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
  /** The "is" / "is not" switch of the open section, and what it is set to. Without it the section has no switch. */
  operator?: SectionOperator;
  onOperatorChange?: (operator: SectionOperator) => void;
  /** Under the options of the open section: the custom range of a date field. */
  footer?: ReactNode;
  /** The header button, so the panel can move focus to the first one. */
  headerRef?: Ref<HTMLButtonElement>;
};

const OPERATORS = [
  { value: 'is', label: 'is' },
  { value: 'is_not', label: 'is not' },
] as const;

/**
 * `filter/section` (components.md, #24): the collapsible category of the filters panel. A 32 px header (`radius/8`,
 * `type/body-medium`): name, the `badge/count` of selected values (only above zero and only while collapsed, where the
 * ticked boxes aren't in view) and a chevron, down when open, right when collapsed. The header is a button with
 * `aria-expanded` (`Enter` or `Space`); the options are checkboxes (`Space`) in `picker/item` rows, the box drawn at rest,
 * which apply at once. Under the header an "is" / "is not" switch (`segmented/control`, no Figma frame yet) says whether
 * the checked values are wanted or not. `Tab` goes through the headers and the open options (accessibility.md, filters panel).
 * Rows are 44 px on phones.
 */
export function FilterSection({
  name,
  count,
  collapsed,
  onToggleCollapsed,
  options,
  onToggle,
  operator,
  onOperatorChange,
  footer,
  headerRef,
}: Props) {
  const bodyId = useId();
  const hasLeading = options.some((option) => option.leading);
  return (
    // A line between sections, as between the groups of a menu.
    <section className="flex flex-col border-b border-border-default pb-4">
      <h3 className="m-0 text-body">
        <button
          ref={headerRef}
          type="button"
          aria-expanded={!collapsed}
          aria-controls={bodyId}
          onClick={onToggleCollapsed}
          className="flex h-32 w-full items-center gap-8 rounded-8 px-8 text-left text-body-medium text-text-primary outline-offset-0 transition-colors duration-(--motion-hover-out) ease-(--motion-hover-easing) hover:bg-surface-hover hover:duration-(--motion-hover-in) focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent-focus max-md:h-44"
        >
          <span className="min-w-0 flex-1 truncate">{name}</span>
          {collapsed && <CountBadge count={count} label="selected" />}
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
        <fieldset id={bodyId} className="m-0 flex min-w-0 flex-col border-0 p-0">
          <legend className="sr-only">{name}</legend>
          {operator && onOperatorChange && (
            // "is" or "is not" for the values below: native radios, so the arrow keys move and choose.
            <SegmentedControl
              label={`${name}: is or is not`}
              options={OPERATORS}
              value={operator}
              onValueChange={onOperatorChange}
              className="mx-8 mb-4 *:flex-1"
            />
          )}
          {options.map((option) => (
            <label
              key={option.value}
              className="relative flex h-32 shrink-0 cursor-default select-none items-center gap-8 rounded-8 px-8 text-body text-text-primary transition-colors duration-(--motion-hover-out) ease-(--motion-hover-easing) hover:bg-surface-hover hover:duration-(--motion-hover-in) has-focus-visible:outline-2 has-focus-visible:-outline-offset-2 has-focus-visible:outline-accent-focus max-md:h-44"
            >
              {/* The box shows at rest, so a row reads as something to tick and not as a legend. */}
              <span className="grid size-16 shrink-0 place-items-center">
                <input
                  type="checkbox"
                  checked={option.checked}
                  onChange={() => onToggle(option.value)}
                  className="peer col-start-1 row-start-1 size-16 appearance-none rounded-4 border border-border-input bg-surface-raised outline-none checked:border-accent-button checked:bg-accent-button"
                />
                <Icon
                  as={IconCheck}
                  size={14}
                  className="pointer-events-none invisible col-start-1 row-start-1 text-accent-on-button peer-checked:visible"
                />
              </span>
              {/* An option without a mark keeps its slot, so the labels of one section share a left edge. */}
              {hasLeading && (
                <span aria-hidden className="grid size-16 shrink-0 place-items-center">
                  {option.leading}
                </span>
              )}
              <span className="min-w-0 flex-1 truncate">{option.label}</span>
            </label>
          ))}
          {footer}
        </fieldset>
      )}
    </section>
  );
}
