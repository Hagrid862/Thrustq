'use client';

import { SegmentedControl as LurtSegmentedControl, Segment } from '@lurtia/lurt';
import type { Icon as TablerIcon } from '@tabler/icons-react';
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
  /** Classes of each label, for one that a narrow place leaves to screen readers. */
  labelClassName?: string;
  className?: string;
};

/**
 * `segmented/control` (components.md): a single-choice group with `radiogroup` semantics (accessibility.md).
 * Lurt's: a pill of the accent slides to the chosen segment. `Tab` enters on the chosen segment and leaves the group, the
 * arrow keys, `Home` and `End` move and select.
 */
export function SegmentedControl<Value extends string>({
  label,
  options,
  value,
  onValueChange,
  iconOnly = false,
  labelClassName,
  className,
}: Props<Value>) {
  return (
    <LurtSegmentedControl
      aria-label={label}
      size="sm"
      value={value}
      onValueChange={(next) => onValueChange(next as Value)}
      className={cx('shrink-0 flex-nowrap whitespace-nowrap', className)}
    >
      {options.map((option) => (
        <Segment
          key={option.value}
          value={option.value}
          disabled={option.disabled}
          aria-label={iconOnly ? option.label : undefined}
          icon={option.icon && <Icon as={option.icon} />}
          className={iconOnly ? 'px-2.5' : 'px-3'}
        >
          {iconOnly ? null : labelClassName ? <span className={labelClassName}>{option.label}</span> : option.label}
        </Segment>
      ))}
    </LurtSegmentedControl>
  );
}
