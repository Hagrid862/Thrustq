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
          'h-input w-full min-w-0 cursor-pointer appearance-none pr-32 pl-8 max-md:h-44',
          textControlEdge,
          'enabled:hover:border-text-tertiary disabled:cursor-default disabled:border-border-default disabled:text-text-disabled',
          'focus-visible:outline-2 focus-visible:outline-accent-focus focus-visible:outline-offset-2 focus-visible:outline-solid',
        )}
      >
        {children}
      </select>
      <Icon
        as={IconChevronDown}
        className="pointer-events-none absolute top-1/2 right-8 -translate-y-1/2 text-text-tertiary"
      />
    </span>
  );
}
