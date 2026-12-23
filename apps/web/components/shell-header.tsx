import type { ReactNode } from 'react';
import { cx } from '../lib/cx';
import { HeaderSearchButton } from './header-search-button';
import { ShellSyncIndicator, ShellSyncNotice } from './shell-sync-indicator';
import { SidebarToggle } from './sidebar-toggle';

type Props = {
  /**
   * The page name, the page's only `h1` (the breadcrumb once there is one). Left out where the content card
   * holds the `h1` itself, as on Not found.
   */
  title?: ReactNode;
  /**
   * The issue view's header holds only the breadcrumb (components.md, "Issue view prototype"): the title there is
   * the `h1` of the content card, so it is a `nav`, not a heading. Used instead of `title`.
   */
  breadcrumb?: ReactNode;
  /** The List | Board switch, right after the title (the prototypes draw it there, not with the actions). */
  views?: ReactNode;
  /** The page's toolbar on the right: Filter, Create issue. */
  actions?: ReactNode;
  className?: string;
};

/**
 * The two Shell C cards share this look: `surface/panel`, 1 px `border/default`, radius 12, the light card shadow.
 * Below 768 px they are full bleed: no radius, border or shadow (layout.md, "Breakpoints (web)").
 */
export const shellCard =
  'rounded-12 border border-border-default bg-surface-panel shadow-card-light max-md:rounded-none max-md:border-0 max-md:shadow-none';

/**
 * The header card (layout.md): 44 high (`size/header`), the sidebar button and the page title on the left, its
 * actions on the right, and the sync indicator before them while the sidebar is out of sight (`ShellSyncIndicator`;
 * a stopped sync has its own line under the card, `ShellSyncNotice`).
 * On phones it is the 48 px `mobile/header` with the menu button and the search button (the command menu), divided from the list by a 1 px `border/default`
 * line.
 * A `header` outside `main`, so it is the page's banner landmark. With neither title nor actions (Not found)
 * it is drawn as a plain card, so screen readers don't meet an empty banner.
 */
export function ShellHeader({ title, breadcrumb, views, actions, className }: Props) {
  const Root = title || breadcrumb || actions ? 'header' : 'div';
  const header = (
    <Root
      className={cx(
        shellCard,
        'flex h-header shrink-0 items-center gap-12 pr-12 pl-16 max-md:h-48 max-md:gap-4 max-md:border-b max-md:px-4 max-md:py-2',
        className,
      )}
    >
      <SidebarToggle />
      <div className="flex min-w-0 flex-1 items-center gap-12 max-md:gap-4">
        <div className="min-w-0">
          {/* On phones the padding (offset by the margin) gives a link inside, the breadcrumb's team, room for a 44 px hit area. */}
          {title && (
            <h1 className="truncate text-header-title text-text-primary max-md:-my-14 max-md:py-14">{title}</h1>
          )}
          {breadcrumb}
        </div>
        {views}
        <span className="flex-1" />
      </div>
      <ShellSyncIndicator />
      {Root === 'header' && <HeaderSearchButton />}
      {actions && <div className="flex shrink-0 items-center gap-12 max-md:gap-4">{actions}</div>}
    </Root>
  );
  return (
    <>
      {header}
      <ShellSyncNotice className={cx(shellCard, 'shrink-0 px-8 py-4 max-md:border-b')} />
    </>
  );
}
