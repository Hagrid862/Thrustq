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
  /** What stands right after the title: a list's page tabs or its count. */
  views?: ReactNode;
  /**
   * The List | Board switch: first of the toolbar on the right, before Filter and Display, so it never reads as one row
   * of choices with the page tabs beside the title.
   */
  layoutSwitch?: ReactNode;
  /** The page's toolbar on the right: Filter, Create issue. */
  actions?: ReactNode;
  /**
   * For a header whose breadcrumb must be read whole (a project's, a cycle's): below `xl` the toolbar's "List | Board",
   * Filter and Display are their icons (they look for `data-compact`), so the names keep the room.
   */
  compact?: boolean;
  /** `false` on the search page, which is a search field itself: no phone search button over it. */
  search?: boolean;
  className?: string;
};

/**
 * The two Shell C cards share this look: `surface/panel`, radius 12 and `shadow/card` (in light it starts with a 1 px ring).
 * Below 768 px they are full bleed: no radius or shadow (layout.md, "Breakpoints (web)").
 */
export const shellCard =
  'rounded-12 border border-transparent bg-surface-panel shadow-card max-md:rounded-none max-md:border-0 max-md:border-border-default max-md:shadow-none';

/**
 * The header card (layout.md): 44 high (`size/header`), the sidebar button and the page title on the left, its
 * actions on the right, and the sync indicator before them while the sidebar is out of sight (`ShellSyncIndicator`;
 * a stopped sync has its own line under the card, `ShellSyncNotice`).
 * On phones it is the 48 px `mobile/header` with the menu button and the search button (the command menu), lifted from
 * the list by the card shadow. Its buttons are 40 wide there, so a page's toolbar stays on the title's line; the title
 * shortens first, and only below 72 px of it do the actions take a second line:
 * five toolbar buttons beside a short title still fit a 360 px phone.
 * A `header` outside `main`, so it is the page's banner landmark. With neither title nor actions (a page still
 * loading) it is drawn as a plain card, so screen readers don't meet an empty banner.
 */
export function ShellHeader({
  title,
  breadcrumb,
  pages,
  views,
  layoutSwitch,
  actions,
  compact,
  search: searchable = true,
  className,
}: Props) {
  const Root = title || breadcrumb || actions ? 'header' : 'div';
  // Phones: actions that don't fit beside 72 px of the title go to a second line, so the title keeps its room.
  const wraps = !pages && Boolean(title) && Boolean(actions);
  const search = searchable && Root === 'header' && (
    <HeaderSearchButton className={wraps ? 'max-md:ml-auto' : undefined} />
  );
  const header = (
    <Root
      data-compact={compact || undefined}
      className={cx(
        shellCard,
        'flex h-header shrink-0 items-center gap-12 pr-12 pl-16 max-md:gap-0 max-md:px-4 max-md:py-2',
        // The phone header is full bleed, with the card's shadow over the list instead of a line.
        'max-md:relative max-md:z-10 max-md:border-b max-md:border-b-transparent max-md:shadow-card',
        'max-md:[&>button]:w-40',
        pages || wraps ? 'max-md:h-auto max-md:flex-wrap' : 'max-md:h-48',
        wraps && 'max-md:min-h-48',
        Boolean(pages) && 'max-md:gap-y-2',
        className,
      )}
    >
      <SidebarToggle />
      {/* With `pages`, phones lay the header's parts out themselves, so that some can go to the second line. */}
      <div
        className={cx(
          'flex min-w-0 flex-1 items-center gap-12 max-md:gap-4',
          Boolean(pages) && 'max-md:contents',
          wraps && 'max-md:flex-[1_1_4.5rem]',
        )}
      >
        <div className={cx('min-w-0', Boolean(pages) && 'max-md:flex-1')}>
          {/* The padding (offset by the margin) keeps the ring of a link inside, which sits 4 px wider than its text, and on
              phones gives the breadcrumb's team room for a 44 px hit area. */}
          {title && (
            <h1 className="-mx-4 -my-2 truncate px-4 py-2 text-header-title text-text-primary max-md:-mx-6 max-md:-my-14 max-md:px-6 max-md:py-14">
              {title}
            </h1>
          )}
          {breadcrumb}
        </div>
        {pages && (
          <>
            {/* Before the pages in the DOM as it is above them on screen, so Tab follows what a phone shows. */}
            <div className="shrink-0 max-md:order-1 md:hidden">{search}</div>
            {/* Ends the first line on phones. */}
            <span aria-hidden className="hidden max-md:order-1 max-md:block max-md:w-full" />
            {/* The second line on phones is as tall as a touch target on every page, with or without buttons on it. */}
            <div className="flex shrink-0 max-md:order-2 max-md:min-h-44 max-md:flex-1 max-md:items-center max-md:pl-8">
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
      {(layoutSwitch || actions) && (
        <div
          className={cx(
            'flex shrink-0 items-center gap-12 max-md:gap-0 max-md:[&_.size-button]:w-40',
            // Phones: a text button at the end keeps the 16 px of the content below; icon buttons sit at the edge.
            'max-md:[&>:is(.h-button,.h-button-sm):last-child]:mr-12',
            Boolean(pages) && 'max-md:order-2',
            (Boolean(pages) || wraps) && 'max-md:ml-auto',
            // A second line is as tall as its touch targets, also where the buttons are lower.
            wraps && 'max-md:min-h-44',
          )}
        >
          {layoutSwitch}
          {actions}
        </div>
      )}
    </Root>
  );
  return (
    <>
      {header}
      <ShellSyncNotice className={cx(shellCard, 'shrink-0 px-8 py-4 max-md:border-b')} />
    </>
  );
}
