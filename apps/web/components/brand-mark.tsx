import type { ComponentPropsWithRef } from 'react';
import { cx } from '../lib/cx';

type Props = Omit<ComponentPropsWithRef<'svg'>, 'children'>;

/**
 * `brand/mark` (components.md, auth components): 24 px, `radius/6`, an `accent/button` square with three "thrust"
 * lines in `accent/on-button`. A placeholder logo until a real one exists. Decorative: the name next to it, or the
 * page, says "Thrustq".
 */
export function BrandMark({ className, ...rest }: Props) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={24}
      height={24}
      aria-hidden
      focusable="false"
      className={cx('shrink-0 text-accent-on-button', className)}
      {...rest}
    >
      <rect width={24} height={24} rx={6} className="fill-accent-button" />
      <path d="M9 8h8M6 12h11M11 16h6" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" />
    </svg>
  );
}
