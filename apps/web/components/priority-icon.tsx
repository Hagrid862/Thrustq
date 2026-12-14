import type { IssuePriority } from '@thrustq/shared';
import type { ComponentPropsWithRef, ReactNode } from 'react';
import { cx } from '../lib/cx';

/** The priority names as the UI writes them (glossary). Also each icon's accessible name. */
export const priorityNames: Record<IssuePriority, string> = {
  urgent: 'Urgent',
  high: 'High',
  medium: 'Medium',
  low: 'Low',
  none: 'No priority',
};

// On the 24-unit grid at 16 px, 1 px is 1.5 units: three 3 px bars, 4, 8 and 12 px high, in a 12 px box.
const barShapes = [
  { x: 3, height: 6 },
  { x: 9.75, height: 12 },
  { x: 16.5, height: 18 },
];

/** `filled` of the three bars in `text/secondary`, the rest in `text/disabled`. */
function bars(filled: number) {
  return barShapes.map(({ x, height }, index) => (
    <rect
      key={x}
      x={x}
      y={21 - height}
      width="4.5"
      height={height}
      rx="1.5"
      className={index < filled ? 'fill-text-secondary' : 'fill-text-disabled'}
    />
  ));
}

/** The shape carries the meaning (icons.md): the bar count, the "!" square or the dashes. */
const shapes: Record<IssuePriority, ReactNode> = {
  urgent: (
    <>
      <rect x="3" y="3" width="18" height="18" rx="3" className="fill-priority-urgent" />
      <path
        d="M12 7.5v5M12 16.5h.01"
        className="stroke-surface-panel"
        strokeWidth={(1.5 * 24) / 16}
        strokeLinecap="round"
      />
    </>
  ),
  high: bars(3),
  medium: bars(2),
  low: bars(1),
  none: barShapes.map(({ x }) => (
    <rect key={x} x={x} y="10.875" width="4.5" height="2.25" rx="1.125" className="fill-text-tertiary" />
  )),
};

type Props = Omit<ComponentPropsWithRef<'svg'>, 'children' | 'aria-label' | 'role'> & {
  priority: IssuePriority;
};

/**
 * `icon/priority/*` (icons.md, custom icons): 16 px, bars, the urgent square or three dashes.
 * Never decorative: it is named after the priority (accessibility.md). `className` is for layout.
 */
export function PriorityIcon({ priority, className, ...rest }: Props) {
  return (
    <svg
      role="img"
      aria-label={priorityNames[priority]}
      focusable="false"
      width={16}
      height={16}
      viewBox="0 0 24 24"
      fill="none"
      className={cx('shrink-0', className)}
      {...rest}
    >
      {shapes[priority]}
    </svg>
  );
}
