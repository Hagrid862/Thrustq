import { cx } from '../lib/cx';
import { BrandLockup } from './brand-lockup';

type Props = { headline: string; className?: string };

/**
 * `auth/brand-hero` (components.md, auth components): the phone version of `auth/brand-panel`, 176 px high, above
 * the form. The same card, grid and glow, `brand/lockup` and the headline in `type/section`. No preview.
 */
export function AuthBrandHero({ headline, className }: Props) {
  return (
    <section
      aria-label="About Thrustq"
      className={cx(
        'relative isolate flex h-176 flex-col justify-between overflow-hidden rounded-12 border border-border-default bg-surface-panel p-24',
        className,
      )}
    >
      <div aria-hidden className="auth-grid absolute inset-0 -z-10" />
      <div
        aria-hidden
        className="absolute -top-120 -right-120 -z-10 size-320 rounded-full bg-surface-selected blur-3xl"
      />
      <BrandLockup />
      <p className="text-section text-text-primary">{headline}</p>
    </section>
  );
}
