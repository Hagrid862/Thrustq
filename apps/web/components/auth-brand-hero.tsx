import { cx } from '../lib/cx';
import { BrandLockup } from './brand-lockup';

type Props = { headline: string; className?: string };

/**
 * `auth/brand-hero` (components.md, auth components): the phone version of `auth/brand-panel`, a slim header above
 * the form: `brand/lockup` and the headline on the card, without the grid (its lines ran through the text) or a
 * preview, so the screen's own heading and field start near the top.
 */
export function AuthBrandHero({ headline, className }: Props) {
  return (
    <section
      aria-label="About Thrustq"
      className={cx(
        'flex flex-col gap-8 rounded-12 border border-transparent bg-surface-panel p-16 shadow-card',
        className,
      )}
    >
      <BrandLockup />
      <p className="text-body text-text-secondary">{headline}</p>
    </section>
  );
}
