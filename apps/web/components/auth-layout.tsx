import type { ReactNode } from 'react';
import { AuthBrandHero } from './auth-brand-hero';
import { BrandLockup } from './brand-lockup';

type Props = {
  /** The right side from 1024 px: an `AuthBrandPanel` with `className="flex-1"`. */
  panel: ReactNode;
  /** The headline of the phone hero, shown instead of the panel below 1024 px. */
  heroHeadline: string;
  /** One `type/small` `text/tertiary` line under the form. */
  footer: ReactNode;
  /** The screen: its `h1`, text and form, in the 360 px column. */
  children: ReactNode;
};

/**
 * The split layout of the sign-in and invitation screens (components.md, onboarding: approved auth redesign). From
 * 1024 px: the form side on the left (`brand/lockup` top left, the 360 px column centred with the footer line under
 * it) and `auth/brand-panel` on the right, 720 px wide from 1280 px and half the window below that. Narrower windows
 * stack `auth/brand-hero` above the form, full bleed with the 8 px margin; phones get 44 px inputs and buttons.
 *
 * A dead end (`AuthFailure`: a link that doesn't work) stands in the same column, so a broken link and a working one
 * are one product.
 *
 * Every auth screen renders it, so #174 and #99 only swap the column's content and the panel's preview.
 */
export function AuthLayout({ panel, heroHeadline, footer, children }: Props) {
  return (
    // On the canvas `surface/hover` can't be seen (1.02:1): text buttons hover with the chip fill.
    <div className="group/auth flex min-h-dvh gap-8 bg-surface-bg p-8 [--surface-hover:var(--surface-chip)]">
      <div className="flex min-w-0 flex-1 flex-col">
        <AuthBrandHero headline={heroHeadline} className="lg:hidden" />
        <div className="hidden px-40 pt-32 lg:block">
          <BrandLockup />
        </div>
        <div className="flex flex-1 flex-col lg:justify-center lg:pb-48">
          <main className="flex justify-center px-8 pt-32 pb-24 lg:px-40 lg:pt-0 lg:pb-24">
            <div className="w-360 max-w-full">{children}</div>
          </main>
          {/* Under the column's left edge, as its text stands. */}
          <footer className="mx-auto w-376 max-w-full px-8 pb-16 text-small text-text-tertiary group-has-data-auth-no-footnote/auth:hidden lg:pb-0">
            {footer}
          </footer>
        </div>
      </div>
      <div className="hidden w-1/2 shrink-0 lg:flex xl:w-720">{panel}</div>
    </div>
  );
}
