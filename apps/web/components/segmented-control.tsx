'use client';

import type { Icon as TablerIcon } from '@tabler/icons-react';
import { useId } from 'react';
import { cx } from '../lib/cx';
import { Icon } from './icon';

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
  className,
}: Props<Value>) {
  const name = useId();

  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={cx(
        'inline-flex h-button shrink-0 gap-2 rounded-6 border border-transparent bg-surface-hover p-2',
        className,
      )}
    >
      {options.map((option) => {
        const checked = option.value === value;
        return (
          <label
            key={option.value}
            className={cx(
              'touch-target inline-flex select-none items-center justify-center gap-6 rounded-4 text-body-medium transition-colors duration-(--motion-hover-out) ease-(--motion-hover-easing) hover:duration-(--motion-hover-in)',
              'has-focus-visible:outline-2 has-focus-visible:outline-accent-focus has-focus-visible:-outline-offset-2 has-focus-visible:outline-solid',
              // Icon-only segments touch: the 44 px hit area keeps its height but not its width, or it covers the neighbour.
              iconOnly ? 'aspect-square before:max-w-full' : 'px-8',
              option.disabled
                ? 'text-text-disabled'
                : checked
                  ? 'bg-surface-segment-selected text-text-primary shadow-control active:bg-surface-selected'
                  : 'text-text-tertiary hover:bg-surface-chip-hover hover:text-text-primary',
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
            {!iconOnly && option.label}
          </label>
        );
      })}
    </div>
  );
}
