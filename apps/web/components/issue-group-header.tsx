import { IconChevronDown, IconPlus } from '@tabler/icons-react';
import type { IssueStatus } from '@thrustq/shared';
import { cx } from '../lib/cx';
import { Icon } from './icon';
import { IconButton } from './icon-button';
import { StatusIcon, statusNames } from './status-icon';

type Props = {
  status: IssueStatus;
  count: number;
  expanded: boolean;
  onToggle: () => void;
  /** Opens the create issue form with this status. Without it the header has no "+". */
  onCreate?: () => void;
};

/**
 * "Done 8 issues": the header button's name (accessibility.md, "Issue list"). It starts with the visible text ("Done 8"),
 * so a person who says the visible words is understood (WCAG 2.5.3, Label in Name).
 */
export function groupLabel(status: IssueStatus, count: number): string {
  return `${statusNames[status]} ${count} ${count === 1 ? 'issue' : 'issues'}`;
}

/**
 * `list/group-header` (components.md, #19): 32 px, status icon, name, count and a chevron on `surface/group-header`.
 * A heading that holds one button with `aria-expanded`; a click anywhere on it except "+" toggles the group. The
 * chevron is decoration: the state is `aria-expanded`, shown by the chevron's direction. "+" is a sibling of the
 * toggle, not inside it, and does not exist on phones.
 */
export function IssueGroupHeader({ status, count, expanded, onToggle, onCreate }: Props) {
  return (
    <div className="group/header relative">
      <h2 className="m-0 text-body">
        <button
          type="button"
          aria-expanded={expanded}
          aria-label={groupLabel(status, count)}
          onClick={onToggle}
          className="flex h-32 max-md:h-44 w-full items-center gap-8 rounded-6 bg-surface-group-header pr-12 pl-16 text-left -outline-offset-2 transition-colors duration-(--motion-hover-out) ease-(--motion-hover-easing) hover:bg-surface-chip-hover hover:duration-(--motion-hover-in)"
        >
          <StatusIcon status={status} aria-hidden />
          <span className="text-body-medium text-text-primary">{statusNames[status]}</span>
          {/* A space between the flex items is not drawn, but it is in the text content, which is "In Progress 0" (Label in Name). */}{' '}
          <span className="text-small text-text-tertiary tabular-nums">{count}</span>
          <Icon
            as={IconChevronDown}
            size={14}
            className={cx(
              'text-text-tertiary transition-transform duration-(--motion-chevron) ease-(--motion-chevron-easing)',
              !expanded && '-rotate-90',
            )}
          />
        </button>
      </h2>
      {onCreate && (
        <IconButton
          icon={IconPlus}
          label={`Create ${statusNames[status]} issue`}
          onClick={onCreate}
          className="absolute top-2 right-12 max-md:hidden"
        />
      )}
    </div>
  );
}
