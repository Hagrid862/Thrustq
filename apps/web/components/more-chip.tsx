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
        'inline-flex h-20 shrink-0 items-center rounded-full border border-transparent bg-surface-chip px-6 text-small text-text-secondary',
        className,
      )}
      {...rest}
    >
      {/* By a pseudo-element with an empty text alternative: inside a button ("Labels: Bug, UI, Infra") a "+1" in the
          text would be a visible word the name doesn't have (WCAG 2.5.3). */}
      <span aria-hidden data-more={`+${count}`} className={'after:content-[attr(data-more)_/_""]'} />
      <span className="sr-only">
        {count} more {count === 1 ? 'label' : 'labels'}
      </span>
    </span>
  );
}
