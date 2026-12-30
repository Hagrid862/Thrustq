import { SidebarItem as LurtItem, SidebarAction } from '@lurtia/lurt';
import type { Icon as TablerIcon } from '@tabler/icons-react';
import Link from 'next/link';
import {
  type ComponentPropsWithRef,
  createContext,
  type ReactNode,
  type Ref,
  useContext,
  useEffect,
  useRef,
} from 'react';
import { cx } from '../lib/cx';
import type { ShortcutId } from '../lib/shortcuts/definitions';
import { useAriaKeyShortcuts } from '../lib/shortcuts/hooks';
import { inertProps } from './button';
import { Icon } from './icon';
import { Tooltip } from './tooltip';

/** The `value` of the Lurt sidebar around the items and of the item that is current, so its pill lies under that one. */
export const currentItem = 'current';

/**
 * Whether the page being shown is one of the favorites'. Then only that row under Favorites is current: it says more than
 * the section or the team the page is also in (a favorite document is under Documents too), and exactly one row is current.
 */
export const CurrentFavorite = createContext(false);

/** The current page, or a page under it (a project's overview keeps the project selected). */
export function isAt(pathname: string | null, href: string) {
  return pathname === href || Boolean(pathname?.startsWith(`${href}/`));
}

/** How long a row that became current is kept in sight, and how far from the edge of the box. */
const REVEAL_MS = 500;
const REVEAL_ROOM = 4;

type Common = {
  /** The leading icon, 16 px. */
  icon?: TablerIcon;
  /** In the icon's place, for one that isn't a Tabler icon: a favorite issue's status. */
  leading?: ReactNode;
  /** The icon's color while the item isn't selected: a project's own. */
  iconClassName?: string;
  /** Up to about four letters in the icon's place while the sidebar shows icons only: a project's prefix. */
  mark?: string;
  label: string;
  /** Something after the label: a count, a lock, a team's name. Leave it out when there is none, so it animates away. */
  trailing?: ReactNode;
  /** The action's shortcut in the registry, as `aria-keyshortcuts`. */
  shortcut?: ShortcutId;
  /** Buttons at the end of the row, beside the link: `SidebarRowAction`s. */
  action?: ReactNode;
  className?: string;
};

type Props = Common &
  (
    | ({
        href: string;
        /** The page being shown. Marked with `aria-current="page"`. */
        selected?: boolean;
        /** A row under Favorites (`CurrentFavorite`). */
        favorite?: boolean;
        onClick?: never;
        unavailable?: never;
        ref?: never;
      } & Pick<ComponentPropsWithRef<'a'>, 'draggable' | 'onDragStart' | 'onDragOver' | 'onDrop' | 'onDragEnd'>)
    | {
        href?: never;
        selected?: never;
        favorite?: never;
        onClick?: () => void;
        /** Why the action can't run right now ("Needs a connection"): it stays focusable and says so. */
        unavailable?: string;
        /** The button, for a dialog it opens to return focus to. */
        ref?: Ref<HTMLButtonElement>;
      }
  );

/** The icon, and the letters that take its place in the rail. Both are there, so one fades into the other. */
function ItemIcon({ icon, iconClassName, leading, mark }: Pick<Common, 'icon' | 'iconClassName' | 'leading' | 'mark'>) {
  const drawn = icon ? <Icon as={icon} className={iconClassName} /> : leading;
  if (!mark) return drawn;
  return (
    <span className="grid place-items-center *:col-start-1 *:row-start-1">
      <span className="motion-fade in-data-collapsed:opacity-0">{drawn}</span>
      <span className="font-semibold text-[10px] uppercase leading-none opacity-0 motion-fade in-data-collapsed:opacity-100">
        {mark}
      </span>
    </span>
  );
}

/**
 * `sidebar/item` (components.md): Lurt's sidebar row, 30 px (44 on touch), an icon and the label. The selected one lies on
 * the accent pill, which slides to it. A link to a page, or a button for an action (Invite people). As icons only it
 * shows the icon or `mark`, and the label on hover and focus.
 */
export function SidebarItem({
  icon,
  iconClassName,
  leading,
  mark,
  label,
  trailing,
  shortcut,
  action,
  className,
  ...target
}: Props) {
  const keyShortcuts = useAriaKeyShortcuts(shortcut);
  const favoriteShown = useContext(CurrentFavorite);
  // Lurt lays the pill under one row, and colors every current one as if it lay under it: there is only ever one.
  const current = target.href !== undefined && target.selected === true && (target.favorite === true || !favoriteShown);
  // A color of its own eases to the pill's as the label does (`motion-row-icon`, globals.css); without one it inherits.
  const iconColor =
    iconClassName &&
    cx('motion-row-icon', current ? 'text-on-accent forced-colors:text-[HighlightText]' : iconClassName);
  const shared = {
    icon: <ItemIcon icon={icon} iconClassName={iconColor} leading={leading} mark={mark} />,
    badge: trailing,
    action,
    actionVisibility: 'hover' as const,
    'aria-keyshortcuts': keyShortcuts,
    children: label,
    // Lurt cuts a long label off; here it ends in an ellipsis.
    className: cx('**:text-ellipsis', className),
  };

  // The current page's row in sight: the rows scroll on their own. For a moment, as rows that just came are still opening.
  const link = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    if (!current) return;
    const end = performance.now() + REVEAL_MS;
    let frame = requestAnimationFrame(function reveal() {
      const box = link.current?.closest('[data-scrolls]');
      const row = link.current?.getBoundingClientRect();
      if (box && row) {
        const { top, bottom } = box.getBoundingClientRect();
        if (row.bottom > bottom - REVEAL_ROOM) box.scrollTop += row.bottom - bottom + REVEAL_ROOM;
        else if (row.top < top + REVEAL_ROOM) box.scrollTop -= top + REVEAL_ROOM - row.top;
      }
      if (performance.now() < end) frame = requestAnimationFrame(reveal);
    });
    return () => cancelAnimationFrame(frame);
  }, [current]);

  if (target.href !== undefined) {
    const { href, selected: _selected, favorite: _favorite, ...drag } = target;
    return (
      <LurtItem
        {...shared}
        {...drag}
        ref={link}
        href={href}
        render={<Link href={href} />}
        value={current ? currentItem : `${href}#${label}`}
      />
    );
  }
  const { onClick, unavailable, ref } = target;
  return (
    <LurtItem
      {...shared}
      ref={ref as Ref<HTMLElement> as Ref<HTMLAnchorElement>}
      value={`action:${label}`}
      unavailable={unavailable}
      onClick={onClick}
    />
  );
}

/** Quiet words after the label: the team of a view. In full colour on the accent, for contrast. Read as part of the row's name. */
export function SidebarDetail({ children }: { children: ReactNode }) {
  return (
    // Only its opacity eases: the color is the row's, and easing an inherited one again would trail the label.
    <span className="max-w-24 truncate text-small opacity-70 motion-fade in-aria-[current=page]:opacity-100">
      <span className="sr-only">, </span>
      {children}
    </span>
  );
}

type RowActionProps = Omit<ComponentPropsWithRef<'button'>, 'children' | 'aria-label'> & {
  icon: TablerIcon;
  /** The accessible name and the tooltip. */
  label: string;
  /** Replaces the label in the tooltip: why it is `aria-disabled`. */
  tooltip?: string;
  /** Makes it a link. */
  href?: string;
};

/** A round button or link at the end of a sidebar row or a group's heading: "+", settings, "⋯". */
export function SidebarRowAction({ icon, label, tooltip, href, onClick, ...rest }: RowActionProps) {
  const { props } = inertProps({ onClick, 'aria-disabled': rest['aria-disabled'] });
  const action = href ? (
    <SidebarAction render={<Link href={href} />} aria-label={label}>
      <Icon as={icon} />
    </SidebarAction>
  ) : (
    <SidebarAction aria-label={label} {...rest} {...props}>
      <Icon as={icon} />
    </SidebarAction>
  );
  return <Tooltip label={tooltip ?? label}>{action}</Tooltip>;
}
