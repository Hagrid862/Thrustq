'use client';

import { IconFilter2 } from '@tabler/icons-react';
import type { ComponentPropsWithRef } from 'react';
import { cx } from '../lib/cx';
import { Appear } from './appear';
import { Button } from './button';
import { filtersToggleAttribute } from './filters-toggle-attribute';
import { headerLabel } from './shell-header';

type Props = Omit<ComponentPropsWithRef<'button'>, 'children' | 'aria-pressed'> & {
  /** The filters panel is open, or filters are set: `surface/selected` and the `accent/focus` outline. */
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
        'pr-2! @max-[56rem]/header:pl-2! max-[400px]:min-w-11 max-[400px]:justify-center',
        active && 'border-accent-focus! bg-surface-selected',
        className,
      )}
      {...rest}
    >
      {/* The narrowest phones have the icon only: the header also holds the menu, Search and Create (#447). */}
      <span className={cx('max-[400px]:sr-only', headerLabel)}>Filter</span>
      <Appear>
        {count > 0 && (
          <span className="motion-item [--collapse-gap:--spacing(2)]">
            <span className="flex">
              <span
                aria-hidden
                className="inline-flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-surface-raised px-1.5 text-micro text-accent-text tabular-nums"
              >
                {count}
              </span>
              <span className="sr-only">, {count} selected</span>
            </span>
          </span>
        )}
      </Appear>
    </Button>
  );
}
