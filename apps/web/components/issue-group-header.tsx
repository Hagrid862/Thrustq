import { IconChevronDown, IconPlus } from '@tabler/icons-react';
import type { ReactNode } from 'react';
import { cx } from '../lib/cx';
import { Icon } from './icon';
import { IconButton } from './icon-button';

type Props = {
  /** The group's name: a status, a priority, a person, a label, a project or a cycle. */
  name: string;
  /** The mark before the name (`GroupIcon`). */
  icon: ReactNode;
  count: number;
  expanded?: boolean;
  /** Without it the header is a plain band: nothing to open or close. */
  onToggle?: () => void;
  /** The group is held open ("Find in view"): the toggle says it does nothing. */
  locked?: boolean;
  /** Opens the create issue form in this group. Without it the header has no "+". */
  onCreate?: () => void;
  /** The "+"'s name: "Create Todo issue". */
  createLabel?: string;
  /** The list's rows have a checkbox gutter (bulk edit): the header's mark starts at the rows' first column. */
  inset?: boolean;
};

/**
 * "Done 8 issues": the header button's name (accessibility.md, "Issue list"). It starts with the visible text ("Done 8"),
 * so a person who says the visible words is understood (WCAG 2.5.3, Label in Name).
 */
export function groupLabel(name: string, count: number): string {
  return `${name} ${count} ${count === 1 ? 'issue' : 'issues'}`;
}

/**
 * `list/group-header` (components.md, #19): 32 px, the group's icon, name, count and a chevron on `surface/group-header`.
 * A heading that holds one button with `aria-expanded`; a click anywhere on it except "+" toggles the group. The
 * chevron is decoration: the state is `aria-expanded`, shown by the chevron's direction. "+" is a sibling of the
 * toggle, not inside it, and does not exist on phones.
 */
export function IssueGroupHeader(props: Props) {
  const { name, icon, count, expanded = true, onToggle, locked, onCreate, createLabel, inset } = props;
  const band = cx(
    'flex h-32 w-full items-center gap-8 rounded-8 border-y border-transparent bg-surface-group-header bg-clip-padding pr-12 text-left',
    inset ? 'pl-32' : 'pl-16',
  );
  const content = (
    <>
      {/* One box for every mark (an 8 px dot to a 16 px avatar), so names start at the same x in each grouping. */}
      <span className="flex size-16 shrink-0 items-center justify-center">{icon}</span>
      <span className="min-w-0 truncate text-body-medium text-text-primary">{name}</span>
      {/* A space between the flex items is not drawn, but it is in the text content, which is "In Progress 0" (Label in Name). */}{' '}
      <span className="text-small text-text-tertiary tabular-nums">{count}</span>
    </>
  );
  if (!onToggle) {
    return (
      <h2 className={cx('m-0 shrink-0 text-body', band)} aria-label={groupLabel(name, count)}>
        {content}
      </h2>
    );
  }
  return (
    <div className="group/header relative">
      <h2 className="m-0 text-body">
        <button
          type="button"
          aria-expanded={expanded}
          aria-disabled={locked || undefined}
          aria-label={groupLabel(name, count)}
          onClick={onToggle}
          // 32 px on a phone too, with a 44 px hit area (`touch-target`). The clear 1 px above and below keeps the bands of
          // collapsed groups apart.
          className={cx(
            'touch-target relative -outline-offset-2 transition-colors duration-(--motion-hover-out) ease-(--motion-hover-easing) hover:bg-surface-chip-hover hover:duration-(--motion-hover-in)',
            band,
          )}
        >
          {content}
          <Icon
            as={IconChevronDown}
            size={14}
            className={cx(
              'shrink-0 text-text-tertiary transition-transform duration-(--motion-chevron) ease-(--motion-chevron-easing)',
              !expanded && '-rotate-90',
              // Nothing to open: no chevron.
              count === 0 && 'invisible',
            )}
          />
        </button>
      </h2>
      {onCreate && (
        <IconButton
          icon={IconPlus}
          label={createLabel ?? `Create ${name} issue`}
          onClick={onCreate}
          className="absolute top-2 right-8 max-md:hidden"
        />
      )}
    </div>
  );
}
