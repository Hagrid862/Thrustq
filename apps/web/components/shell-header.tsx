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
  /**
   * The pages of the thing in the title (a project's "Issues | Overview"), right after it. A phone header has no room
   * for them, so there they get a second line, with the actions at its end, and the title keeps the first.
   */
  pages?: ReactNode;
  /** The List | Board switch, right after the title (the prototypes draw it there, not with the actions). */
  views?: ReactNode;
  /** The page's toolbar on the right: Filter, Create issue. */
  actions?: ReactNode;
  className?: string;
};

/**
 * The label of a header button that also has an icon. In a header card under 896 px (a laptop's window beside the
 * sidebar) only the icon shows, as on phones: the page's title would else be cut away. The label stays its name.
 */
export const headerLabel = '@max-[56rem]/header:sr-only';

/**
 * The two Shell C cards share this look: `surface/panel`, 24 px corners and Lurt's soft shadow, no border.
 * Below 768 px they are full bleed: no radius or shadow (layout.md, "Breakpoints (web)").
 */
export const shellCard =
  'rounded-xl bg-surface-panel shadow-soft-4 max-md:rounded-none max-md:shadow-none forced-colors:border';

/**
 * The header card (layout.md): 56 high (`size/header`), the sidebar button and the page title on the left, its
 * actions on the right, and the sync indicator before them while the sidebar is out of sight (`ShellSyncIndicator`;
 * a stopped sync has its own line under the card, `ShellSyncNotice`).
 * On phones it is the 48 px `mobile/header` with the menu button and the search button (the command menu), divided from the list by a 1 px `border/default`
 * line.
 * A `header` outside `main`, so it is the page's banner landmark. With neither title nor actions (Not found)
 * it is drawn as a plain card, so screen readers don't meet an empty banner.
 */
export function ShellHeader({ title, breadcrumb, pages, views, actions, className }: Props) {
  const Root = title || breadcrumb || actions ? 'header' : 'div';
  // Phones: actions that don't fit beside the whole title go to a second line, so the title isn't cut short.
  const wraps = !pages && Boolean(title) && Boolean(actions);
  const search = Root === 'header' && <HeaderSearchButton className={wraps ? 'max-md:ml-auto' : undefined} />;
  const header = (
    <Root
      className={cx(
        shellCard,
        // Its buttons keep only their icons where the card itself is narrow (`headerLabel`), so the title keeps its room.
        '@container/header flex h-header shrink-0 items-center gap-3 pr-3 pl-3 max-md:gap-1 max-md:border-border-default max-md:border-b max-md:px-1 max-md:py-0.5',
        pages || wraps ? 'max-md:h-auto max-md:flex-wrap' : 'max-md:h-12',
        wraps && 'max-md:min-h-12',
        className,
      )}
    >
      <SidebarToggle />
      {/* With `pages`, phones lay the header's parts out themselves, so that some can go to the second line. */}
      <div
        className={cx(
          'flex min-w-0 flex-1 items-center gap-3 max-md:gap-1',
          Boolean(pages) && 'max-md:contents',
          // Sized by the title to decide the wrap, and capped so the menu and search buttons stay on its line.
          wraps && 'max-md:max-w-[calc(100%-8rem)] max-md:flex-auto',
        )}
      >
        <div className={cx('min-w-0', Boolean(pages) && 'max-md:flex-1')}>
          {/* On phones the padding (offset by the margin) gives a link inside, the breadcrumb's team, room for a 44 px hit area. */}
          {title && (
            <h1 className="truncate text-header-title text-text-primary max-md:-my-3.5 max-md:py-3.5">{title}</h1>
          )}
          {breadcrumb}
        </div>
        {pages && (
          <>
            {/* Before the pages in the DOM as it is above them on screen, so Tab follows what a phone shows. */}
            <div className="shrink-0 max-md:order-1 md:hidden">{search}</div>
            {/* Ends the first line on phones. */}
            <span aria-hidden className="hidden max-md:order-1 max-md:block max-md:w-full" />
            {/* As high as the touch targets beside them, also where there are none: the line is the same on every page. */}
            <div className="flex shrink-0 max-md:order-2 max-md:min-h-11 max-md:flex-1 max-md:items-center max-md:pl-2">
              {pages}
            </div>
          </>
        )}
        {/* The second line on phones too (a narrow window with a mouse draws the switch there). */}
        {pages ? <div className="flex shrink-0 max-md:order-2">{views}</div> : views}
        <span className={cx('flex-1', Boolean(pages) && 'max-md:hidden')} />
      </div>
      <ShellSyncIndicator />
      {!pages && search}
      {actions && (
        <div
          className={cx(
            'flex shrink-0 items-center gap-3 max-md:gap-1',
            Boolean(pages) && 'max-md:order-2',
            (Boolean(pages) || wraps) && 'max-md:ml-auto',
            // A second line is as tall as its touch targets, also where the buttons are lower.
            wraps && 'max-md:min-h-11',
          )}
        >
          {actions}
        </div>
      )}
    </Root>
  );
  return (
    <>
      {header}
      <ShellSyncNotice className={cx(shellCard, 'shrink-0 px-2 py-1 max-md:border-border-default max-md:border-b')} />
    </>
  );
}
