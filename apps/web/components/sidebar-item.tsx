import type { Icon as TablerIcon } from '@tabler/icons-react';
import Link from 'next/link';
import type { ReactNode, Ref } from 'react';
import { cx } from '../lib/cx';
import type { ShortcutId } from '../lib/shortcuts/definitions';
import { useAriaKeyShortcuts } from '../lib/shortcuts/hooks';
import { Icon } from './icon';
import { ShortcutKeys } from './shortcut-keys';
import { forcedColorsSelected } from './tabs';
import { Tooltip } from './tooltip';

type Common = {
  /** The 16 px leading icon. A team row has none: its chevron comes after the name. */
  icon?: TablerIcon;
  /** In the icon's place, for one that isn't a Tabler icon: a favorite issue's status. */
  leading?: ReactNode;
  /** The icon's color while the item isn't selected: a project's own. */
  iconClassName?: string;
  label: string;
  /** Something after the label: a count or a chevron. */
  trailing?: ReactNode;
  /** The action's shortcut in the registry (`search`, "/"): a keycap after the label and `aria-keyshortcuts`. */
  shortcut?: ShortcutId;
  /** One indent step (16 px): projects under their team. The row, and so its highlight, starts 16 px in. */
  indent?: boolean;
  className?: string;
};

type Props = Common &
  (
    | {
        href: string;
        /** The page being shown. Marked with `aria-current="page"`. */
        selected?: boolean;
        onClick?: never;
        unavailable?: never;
        ref?: never;
      }
    | {
        href?: never;
        selected?: never;
        onClick?: () => void;
        /**
         * Why the action can't run right now ("Needs a connection"). The button stays focusable but `aria-disabled`,
         * and a tooltip gives the reason (accessibility.md, "Disabled actions"). The click does nothing.
         */
        unavailable?: string;
        /** The button, for a dialog it opens to return focus to. */
        ref?: Ref<HTMLButtonElement>;
      }
  );

/**
 * Shared by the item and the sidebar's own rows (the workspace menu): 28 high, radius 6, inset focus ring. 44 high
 * on phones, where the sidebar is the drawer and rows are touch targets (layout.md, "Breakpoints (web)").
 */
export const sidebarRow =
  'flex h-sidebar-item min-w-0 max-md:h-44 items-center gap-8 rounded-8 pr-6 pl-8 text-body focus-visible:-outline-offset-2 transition-colors duration-(--motion-hover-out) ease-(--motion-hover-easing) hover:duration-(--motion-hover-in)';

/**
 * For the containers that show the sidebar at level 3 (peek, overlay, drawer): `surface/raised` is darker than the
 * dark `surface/overlay`, so the selected item takes `surface/overlay-hover` there, like
 * the active item of a menu.
 */
export const sidebarOnOverlay = '[&_[aria-current=page]]:bg-surface-overlay-hover';

/**
 * `sidebar/item` (components.md): 28 px (`size/sidebar-item`), a 16 px icon and the label. `Selected`:
 * a raised `surface/raised` pill (`shadow/control`), medium `text/primary` label, `accent/text` icon. A link to a page, or a button for an action
 * (Search issues, Invite people).
 *
 * Icons are props, so this renders inside a client component (the `Sidebar`): Tabler icons can't cross the
 * server to client boundary.
 */
export function SidebarItem({
  icon,
  iconClassName,
  leading,
  label,
  trailing,
  shortcut,
  indent,
  className,
  ref,
  ...target
}: Props) {
  const keyShortcuts = useAriaKeyShortcuts(shortcut);
  const selected = 'href' in target && target.selected;
  const classes = cx(
    sidebarRow,
    selected
      ? cx(
          'bg-surface-raised font-medium text-text-primary shadow-control focus-visible:outline-2 focus-visible:-outline-offset-2',
          forcedColorsSelected,
        )
      : 'group/sidebar-item text-text-secondary hover:bg-surface-chip',
    indent && 'ml-16',
    className,
  );
  const content = (
    <>
      {icon && <Icon as={icon} className={selected ? 'text-accent-text' : iconClassName} />}
      {leading}
      <span className="min-w-0 flex-1 truncate text-left">{label}</span>
      {trailing}
      {shortcut && <ShortcutKeys shortcut={shortcut} aria-hidden />}
    </>
  );

  if (target.href !== undefined) {
    return (
      <Link
        href={target.href}
        aria-current={selected ? 'page' : undefined}
        aria-keyshortcuts={keyShortcuts}
        className={classes}
      >
        {content}
      </Link>
    );
  }
  const button = (
    <button
      ref={ref}
      type="button"
      onClick={target.unavailable ? undefined : target.onClick}
      aria-disabled={target.unavailable ? true : undefined}
      aria-keyshortcuts={keyShortcuts}
      className={cx(classes, 'w-full', target.unavailable && 'text-text-disabled')}
    >
      {content}
    </button>
  );
  return target.unavailable ? (
    <Tooltip label={target.unavailable} side="right">
      {button}
    </Tooltip>
  ) : (
    button
  );
}
