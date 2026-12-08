import type { ComponentPropsWithRef, ReactNode } from 'react';
import { cx } from '../lib/cx';

/** The `label/*` tokens, the values of `label.color` (data-model.md). */
export type LabelColor = 'red' | 'blue' | 'purple' | 'orange' | 'green';

const dots: Record<LabelColor, string> = {
  red: 'bg-label-red',
  blue: 'bg-label-blue',
  purple: 'bg-label-purple',
  orange: 'bg-label-orange',
  green: 'bg-label-green',
};

type Props = Omit<ComponentPropsWithRef<'span'>, 'children' | 'color'> & {
  color: LabelColor;
  /** The label's name. Always shown: the dot's color is never the only signal. */
  children: ReactNode;
};

/** `chip/label` (components.md): 20 px, an 8 px dot and the name, `border/strong` edge. */
export function LabelChip({ color, children, className, ...rest }: Props) {
  return (
    <span
      className={cx(
        'inline-flex h-20 max-w-full shrink-0 items-center gap-6 rounded-6 border border-border-strong px-8 text-small-medium text-text-secondary',
        className,
      )}
      {...rest}
    >
      <span aria-hidden className={cx('size-8 shrink-0 rounded-full', dots[color])} />
      <span className="truncate">{children}</span>
    </span>
  );
}
