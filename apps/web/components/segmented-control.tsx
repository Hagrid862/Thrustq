'use client';

import type { Icon as TablerIcon } from '@tabler/icons-react';
import { useId } from 'react';
import { cx } from '../lib/cx';
import { Icon } from './icon';
import { linkTrack, tabIdle, tabItem, tabLink, tabSelected, tabTrack } from './tabs';

export type SegmentedOption<Value extends string> = {
  value: Value;
  /** Visible label, or the accessible name when the control is icon-only. */
  label: string;
  icon?: TablerIcon;
  /** A segment for a view that isn't built yet: greyed, skipped by the arrow keys, never chosen. */
  disabled?: boolean;
};

type Props<Value extends string> = {
  /** The group's accessible name ("View"). */
  label: string;
  options: readonly SegmentedOption<Value>[];
  value: Value;
  onValueChange: (value: Value) => void;
  /** Figma `Style=icon-only`: icons only, the label becomes each segment's accessible name. */
  iconOnly?: boolean;
  /** Drawn as page tabs, not as a switch: for a choice of what the page lists, in the header beside the title. */
  tabs?: boolean;
  className?: string;
};

/**
 * `segmented/control` (components.md): a single-choice group with `radiogroup` semantics (accessibility.md).
 * Each segment is a native radio, so the browser does the keyboard part: `Tab` enters on the selected
 * segment and leaves the group, the arrow keys move and select (wrapping at the ends).
 * The radio is visually hidden; its segment draws the inset focus ring.
 */
export function SegmentedControl<Value extends string>({
  label,
  options,
  value,
  onValueChange,
  iconOnly = false,
  tabs = false,
  className,
}: Props<Value>) {
  const name = useId();

  return (
    <div role="radiogroup" aria-label={label} className={cx(tabs ? linkTrack : tabTrack, className)}>
      {options.map((option) => {
        const checked = option.value === value;
        return (
          <label
            key={option.value}
            // The icon alone in a narrow or compact header: the words come on hover.
            title={option.icon ? option.label : undefined}
            className={cx(
              tabs ? tabLink(checked) : tabItem,
              'has-focus-visible:outline-2 has-focus-visible:outline-accent-focus has-focus-visible:-outline-offset-2 has-focus-visible:outline-solid',
              // Icon-only segments touch: the 44 px hit area keeps its height but not its width, or it covers the neighbour.
              iconOnly
                ? 'aspect-square before:max-w-full'
                : // A compact header (`ShellHeader`) shows the icons only below `xl`. A tab brings its own padding.
                  !tabs &&
                    'px-8 max-xl:in-data-compact:aspect-square max-xl:in-data-compact:px-0 max-xl:in-data-compact:before:max-w-full',
              option.disabled
                ? 'text-text-disabled'
                : tabs
                  ? undefined
                  : checked
                    ? cx(tabSelected, 'active:bg-surface-selected')
                    : tabIdle,
            )}
          >
            <input
              type="radio"
              name={name}
              value={option.value}
              checked={checked}
              disabled={option.disabled}
              onChange={() => onValueChange(option.value)}
              aria-label={iconOnly ? option.label : undefined}
              className="sr-only"
            />
            {option.icon && <Icon as={option.icon} />}
            {!iconOnly && <span className="max-xl:in-data-compact:sr-only">{option.label}</span>}
          </label>
        );
      })}
    </div>
  );
}
