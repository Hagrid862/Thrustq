import { cx } from '../lib/cx';
import { BrandMark } from './brand-mark';

/** `brand/lockup` (components.md, auth components): `brand/mark` and "Thrustq" in `type/section`, 8 apart. */
export function BrandLockup({ className }: { className?: string }) {
  return (
    <span translate="no" className={cx('inline-flex items-center gap-8 text-section text-text-primary', className)}>
      <BrandMark />
      Thrustq
    </span>
  );
}
