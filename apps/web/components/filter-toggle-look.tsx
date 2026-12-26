import { cx } from '../lib/cx';
import { headerToggleOnPhone } from './header-button';

/** The classes and the content of `filter/toggle`, shared with the Inbox, whose "Filter" opens a menu, not a panel. */
export function filterToggleClass(active: boolean, count: number) {
  return cx(
    'pr-8!',
    headerToggleOnPhone,
    active && 'bg-surface-selected [&_svg]:text-accent-text',
    // Without a count badge, a dot: the state doesn't depend on color or a faint fill (as on Display).
    active &&
      count === 0 &&
      'relative after:absolute after:-top-2 after:-right-2 after:size-6 after:rounded-full after:bg-accent-focus max-md:after:top-8 max-md:after:right-8',
  );
}

export function FilterToggleLabel({ count }: { count: number }) {
  return (
    <>
      {/* The narrowest phones have the icon only: the header also holds the menu, Search and Create (#447). */}
      <span className="max-[400px]:sr-only max-xl:in-data-compact:sr-only">Filter</span>
      {count > 0 && (
        <>
          <span
            aria-hidden
            className="inline-flex h-18 min-w-18 items-center justify-center rounded-full bg-surface-raised px-6 text-micro text-accent-text tabular-nums"
          >
            {count}
          </span>
          <span className="sr-only">, {count} selected</span>
        </>
      )}
    </>
  );
}
