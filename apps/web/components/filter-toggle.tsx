'use client';

import { IconFilter2 } from '@tabler/icons-react';
import type { ComponentPropsWithRef } from 'react';
import { cx } from '../lib/cx';
import { Button } from './button';
import { FilterToggleLabel, filterToggleClass } from './filter-toggle-look';
import { filtersToggleAttribute } from './filters-toggle-attribute';

type Props = Omit<ComponentPropsWithRef<'button'>, 'children' | 'aria-pressed'> & {
  /** Filters are set: `surface/selected`, an `accent/text` icon and, with no count, a dot. */
  active?: boolean;
  /** The panel is open: `aria-pressed` and `surface/selected`, without the teal of set filters. Defaults to `active`. */
  pressed?: boolean;
  /** How many filters are set (one per chip in the filter bar); shown only above zero. */
  count?: number;
};

/**
 * `filter/toggle` (components.md, #24): the toolbar button that opens and closes the filters panel, 28 px, `icon/filter`
 * and "Filter". Every toolbar uses it; there is no plain Filter button. `aria-pressed` follows the panel being open; on
 * the Inbox it opens a menu (`aria-haspopup="menu"`) and has no pressed state.
 * The panel itself arrives with #122: until then a page passes `disabled`.
 */
export function FilterToggle({ active = false, pressed = active, count = 0, className, ...rest }: Props) {
  return (
    <Button
      variant="text"
      title="Filter"
      icon={IconFilter2}
      // A trigger that opens a menu (the Inbox) is not a toggle.
      aria-pressed={rest['aria-haspopup'] === 'menu' ? undefined : pressed}
      {...{ [filtersToggleAttribute]: '' }}
      // The dot says something is filtering: a panel that is only open has the pressed fill.
      className={cx(
        filterToggleClass(active, count),
        pressed && 'bg-surface-selected',
        pressed && count === 0 && 'after:hidden',
        className,
      )}
      {...rest}
    >
      <FilterToggleLabel count={count} />
    </Button>
  );
}
