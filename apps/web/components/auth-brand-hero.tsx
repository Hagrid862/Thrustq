import { cx } from '../lib/cx';
import { BrandLockup } from './brand-lockup';

type Props = { headline: string; className?: string };

/**
 * `auth/brand-hero` (components.md, auth components): the phone version of `auth/brand-panel`, a slim header above
 * the form: `brand/lockup` and the headline, with no card, grid or preview, so the screen's own heading and field start near the top.
 */
export function AuthBrandHero({ headline, className }: Props) {
  return (
    <section
      aria-label="About Thrustq"
      // Bare on the canvas, as the lockup of the dead ends is: the form is what stands out.
      className={cx('flex flex-col gap-8 px-8 pt-8', className)}
    >
      <BrandLockup />
      <p className="text-body text-text-secondary">{headline}</p>
    </section>
  );
}
