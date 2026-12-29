'use client';

import { IconChevronDown } from '@tabler/icons-react';
import type { ComponentPropsWithRef } from 'react';
import { cx } from '../lib/cx';
import { useFieldControl } from './field';
import { Icon } from './icon';
import { textControlEdge } from './text-input';

type Props = Omit<ComponentPropsWithRef<'select'>, 'className'> & {
  /** Layout only, on the box around the control. */
  className?: string;
};

/** A native `select` drawn like `input` (components.md): a real label and every browser's picker. Label it with `Field`. */
export function Select({ className, children, ...rest }: Props) {
  const control = useFieldControl(rest);
  return (
    <span className={cx('relative flex', className)}>
      <select
        {...control}
        className={cx(
          'h-input w-full min-w-0 cursor-pointer appearance-none rounded-control pr-10 pl-4 max-md:h-11',
          textControlEdge,
        )}
      >
        {children}
      </select>
      <Icon
        as={IconChevronDown}
        className="pointer-events-none absolute top-1/2 right-4 -translate-y-1/2 text-text-tertiary"
      />
    </span>
  );
}
