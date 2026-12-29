import type { ComponentPropsWithRef } from 'react';
import { cx } from '../lib/cx';

type Props = ComponentPropsWithRef<'kbd'>;

/**
 * The boxed keycap `kbd` (components.md): 20 px, `type/micro`, Lurt's key fill and edge.
 * Used in tooltips, menu and picker items and the command menu. A labeled button shows its
 * shortcut as plain text instead (see `Button`). `className` is for layout, not colors.
 */
export function Kbd({ className, ...rest }: Props) {
  return (
    <kbd
      className={cx(
        'inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-xs border border-divider bg-key px-1.5 font-sans text-micro text-text-secondary shadow-elevation-1',
        className,
      )}
      {...rest}
    />
  );
}
