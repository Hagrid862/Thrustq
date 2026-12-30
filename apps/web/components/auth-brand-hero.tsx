import { cx } from '../lib/cx';
import { BrandLockup } from './brand-lockup';

type Props = { headline: string; className?: string };

/**
 * `auth/brand-hero` (components.md, auth components; the look is lurt.md's): the phone version of `auth/brand-panel`,
 * at least 144 px high, above the card. The same soft accent card, `brand/lockup` and the headline in `type/section`.
 * No preview.
 */
export function AuthBrandHero({ headline, className }: Props) {
  return (
    <section
      aria-label="About Thrustq"
      className={cx(
        'flex min-h-36 flex-col justify-between gap-6 rounded-xl bg-surface-selected p-6 forced-colors:border',
        className,
      )}
    >
      <BrandLockup />
      <p className="text-section text-text-primary">{headline}</p>
    </section>
  );
}
