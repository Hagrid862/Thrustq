import type { ComponentPropsWithRef } from 'react';
import { cx } from '../lib/cx';

type Props = ComponentPropsWithRef<'kbd'>;

/**
 * The boxed keycap `kbd` (components.md): 18 px, `type/micro`, `border/strong`, `radius/4`.
 * Used in tooltips, menu and picker items and the command menu. A labeled button shows its
 * shortcut as plain text instead (see `Button`). `className` is for layout, not colors. In a hovered sidebar row the fill
 * is `surface/segment-selected`: a chip on the row's chip would drop under 4.5:1.
 */
export function Kbd({ className, ...rest }: Props) {
  return (
    <kbd
      // A key's name is what the keyboard says: a page translation must leave it.
      translate="no"
      className={cx(
        'inline-flex h-18 min-w-18 shrink-0 items-center justify-center rounded-4 border border-transparent bg-surface-chip px-4 font-sans text-micro text-text-secondary group-hover/sidebar-item:bg-surface-segment-selected',
        className,
      )}
      {...rest}
    />
  );
}
