import type { ComponentPropsWithRef } from 'react';
import { cx } from '../lib/cx';

type Props = ComponentPropsWithRef<'kbd'>;

/**
 * The boxed keycap `kbd` (components.md): 18 px, `type/micro`, `border/strong`, `radius/4`.
 * Used in tooltips, menu and picker items and the command menu. A labeled button shows its
 * shortcut as plain text instead (see `Button`). `className` is for layout, not colors.
 */
export function Kbd({ className, ...rest }: Props) {
  return (
    <kbd
      className={cx(
        'inline-flex h-4.5 min-w-4.5 shrink-0 items-center justify-center rounded-4 border border-border-strong bg-surface-raised px-1 font-sans text-micro text-text-tertiary',
        className,
      )}
      {...rest}
    />
  );
}
