'use client';

import { IconFilter2 } from '@tabler/icons-react';
import type { ComponentPropsWithRef } from 'react';
import { cx } from '../lib/cx';
import { Button } from './button';
import { filtersToggleAttribute } from './filters-toggle-attribute';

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
      className={cx(active && 'border-accent-focus! bg-surface-selected', className)}
      {...rest}
    >
      Filter
      {count > 0 && (
        <>
          <span aria-hidden className="rounded-full bg-surface-raised px-4 text-small text-text-secondary">
            {count}
          </span>
          <span className="sr-only">, {count} selected</span>
        </>
      )}
    </Button>
  );
}
