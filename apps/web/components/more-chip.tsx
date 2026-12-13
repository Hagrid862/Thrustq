import type { ComponentPropsWithRef } from 'react';
import { cx } from '../lib/cx';

type Props = Omit<ComponentPropsWithRef<'span'>, 'children'> & {
  /** How many labels are not shown. */
  count: number;
};

/** `chip/more` (components.md): the "+1" after two label chips. Read as "1 more label". */
export function MoreChip({ count, className, ...rest }: Props) {
  return (
    <span
      className={cx(
        'inline-flex h-20 shrink-0 items-center rounded-full border border-border-strong px-6 text-small text-text-tertiary',
        className,
      )}
      {...rest}
    >
      <span aria-hidden>+{count}</span>
      <span className="sr-only">
        {count} more {count === 1 ? 'label' : 'labels'}
      </span>
    </span>
  );
}
