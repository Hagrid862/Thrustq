'use client';

import { IconFilter2 } from '@tabler/icons-react';
import type { ComponentPropsWithRef } from 'react';
import { cx } from '../lib/cx';
import { Button } from './button';
import { filtersToggleAttribute } from './filters-toggle-attribute';

type Props = Omit<ComponentPropsWithRef<'button'>, 'children' | 'aria-pressed'> & {
  /** The filters panel is open, or filters are set: `surface/selected` and an `accent/text` icon. */
  active?: boolean;
  /** The panel is open: `aria-pressed`. Defaults to `active`, which also covers filters being set. */
  pressed?: boolean;
  /** How many filter values are selected; shown only above zero. */
  count?: number;
};

/**
 * `filter/toggle` (components.md, #24): the toolbar button that opens and closes the filters panel, 28 px, `icon/filter`
 * and "Filter". Every toolbar uses it; there is no plain Filter button. `aria-pressed` follows the panel being open.
 * The panel itself arrives with #122: until then a page passes `disabled`.
 */
export function FilterToggle({ active = false, pressed = active, count = 0, className, ...rest }: Props) {
  return (
    <Button
      icon={IconFilter2}
      aria-pressed={pressed}
      {...{ [filtersToggleAttribute]: '' }}
      className={cx(
        'pr-8! max-[400px]:min-w-44 max-[400px]:justify-center',
        active && 'bg-surface-selected [&_svg]:text-accent-text',
        // Without a count badge, a dot: the state doesn't depend on color or a faint fill (as on Display).
        active &&
          count === 0 &&
          'relative after:absolute after:-top-2 after:-right-2 after:size-6 after:rounded-full after:bg-accent-focus',
        className,
      )}
      {...rest}
    >
      {/* The narrowest phones have the icon only: the header also holds the menu, Search and Create (#447). */}
      <span className="max-[400px]:sr-only">Filter</span>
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
    </Button>
  );
}
