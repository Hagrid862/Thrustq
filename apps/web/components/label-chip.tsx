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

/**
 * `dot/label`: the 8 px dot of a label, in the label's `label/*` color. Decorative: the name always goes with it.
 * `chip/label` draws a 6 px one.
 */
export function LabelDot({ color, className = 'size-8' }: { color: LabelColor; className?: string }) {
  return <span aria-hidden className={cx('shrink-0 rounded-full forced-color-adjust-none', dots[color], className)} />;
}

type Props = Omit<ComponentPropsWithRef<'span'>, 'children' | 'color'> & {
  color: LabelColor;
  /** The label's name. Always shown: the dot's color is never the only signal. */
  children: ReactNode;
};

/** `chip/label` (components.md): a 20 px pill, a 6 px dot and the name in `type/small`, a quiet `border/default` edge. */
export function LabelChip({ color, children, className, ...rest }: Props) {
  return (
    <span
      className={cx(
        'inline-flex h-20 max-w-full shrink-0 items-center gap-6 rounded-full border border-transparent bg-surface-chip pr-8 pl-6 text-small text-text-secondary',
        className,
      )}
      {...rest}
    >
      <LabelDot color={color} className="size-6" />
      <span className="truncate">{children}</span>
    </span>
  );
}
