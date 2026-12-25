import type { IssueStatus, LabelColor } from '@thrustq/shared';
import type { ComponentPropsWithRef, ReactNode } from 'react';
import { cx } from '../lib/cx';

/** The status names as the UI writes them (glossary). Also each icon's accessible name. */
export const statusNames: Record<IssueStatus, string> = {
  triage: 'Triage',
  backlog: 'Backlog',
  todo: 'Todo',
  in_progress: 'In Progress',
  in_review: 'In Review',
  done: 'Done',
  canceled: 'Canceled',
  duplicate: 'Duplicate',
};

const colors: Record<IssueStatus, string> = {
  triage: 'text-label-orange',
  backlog: 'text-status-backlog',
  todo: 'text-status-todo',
  in_progress: 'text-status-in-progress',
  in_review: 'text-status-in-review',
  done: 'text-status-done',
  canceled: 'text-status-canceled',
  duplicate: 'text-status-canceled',
};

// On the 24-unit grid at 14 px, a ring of radius 9 with a 1.5 px stroke is 12 px across.
const ring = <circle cx="12" cy="12" r="9" />;
const disc = <circle cx="12" cy="12" r="9" fill="currentColor" />;

/** The shape carries the meaning (icons.md); the color only reinforces it. */
const shapes: Record<IssueStatus, ReactNode> = {
  triage: (
    <>
      {disc}
      <path d="M8 12h8M10 9.5L7.5 12l2.5 2.5M14 9.5l2.5 2.5l-2.5 2.5" className="stroke-surface-panel" />
    </>
  ),
  // Eight dashes: `pathLength` makes each dash and gap pair one unit long.
  backlog: <circle cx="12" cy="12" r="9" pathLength="8" strokeDasharray="0.27 0.73" />,
  todo: ring,
  in_progress: (
    <>
      {ring}
      <path d="M12 7a5 5 0 0 1 0 10Z" fill="currentColor" stroke="none" />
    </>
  ),
  in_review: (
    <>
      {ring}
      <path d="M12 12V7a5 5 0 1 1-5 5Z" fill="currentColor" stroke="none" />
    </>
  ),
  done: (
    <>
      {disc}
      <path d="M8 12.5l2.5 2.5l5.5-5.5" className="stroke-surface-panel" />
    </>
  ),
  canceled: (
    <>
      {disc}
      <path d="M9 9l6 6M15 9l-6 6" className="stroke-surface-panel" />
    </>
  ),
  duplicate: (
    <>
      {disc}
      <path d="M8.5 13l4.5-4.5M11 15.5l4.5-4.5" className="stroke-surface-panel" />
    </>
  ),
};

/** A team's own color for a status (#714), over the category's. */
const teamColors: Record<LabelColor, string> = {
  red: 'text-label-red',
  blue: 'text-label-blue',
  purple: 'text-label-purple',
  orange: 'text-label-orange',
  green: 'text-label-green',
};

type Props = Omit<ComponentPropsWithRef<'svg'>, 'children' | 'aria-label' | 'role' | 'name' | 'color'> & {
  status: IssueStatus;
  /** The team's name for the status, over the category's. */
  name?: string;
  color?: LabelColor | null;
};

/**
 * `icon/status/*` (icons.md, custom icons): 14 px, shape and `status/*` color. Never decorative:
 * it is named after the status (accessibility.md). `className` is for layout, not colors.
 */
export function StatusIcon({ status, name, color, className, ...rest }: Props) {
  return (
    <svg
      role="img"
      aria-label={name ?? statusNames[status]}
      focusable="false"
      width={14}
      height={14}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={(1.5 * 24) / 14}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={cx('shrink-0', color ? teamColors[color] : colors[status], className)}
      {...rest}
    >
      {shapes[status]}
    </svg>
  );
}
