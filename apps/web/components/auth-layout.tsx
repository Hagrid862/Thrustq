import type { ReactNode } from 'react';
import { AuthBrandHero } from './auth-brand-hero';
import { AuthCard } from './auth-card';
import { BrandLockup } from './brand-lockup';

type Props = {
  /** The right side from 1024 px: an `AuthBrandPanel` with `className="flex-1"`. */
  panel: ReactNode;
  /** The headline of the phone hero, shown instead of the panel below 1024 px. */
  heroHeadline: string;
  /** One `type/small` `text/tertiary` line at the bottom of the card. */
  footer: ReactNode;
  /** The screen: its `h1`, text and form, in the 360 px column. */
  children: ReactNode;
};

/**
 * The split layout of the sign-in and invitation screens (docs/design/lurt.md, "Pages outside the shell"). From
 * 1024 px: the form side on the left (`brand/lockup` top left, the card centred) and `auth/brand-panel` on the right,
 * 720 px wide from 1280 px and half the window below that. Narrower windows stack `auth/brand-hero` above the card,
 * as wide as the card, with the 8 px margin; inputs and buttons are 48 px on every width.
 *
 * Every auth screen renders it, so #174 and #99 only swap the column's content and the panel's preview.
 */
export function AuthLayout({ panel, heroHeadline, footer, children }: Props) {
  return (
    <div className="flex min-h-dvh gap-2 bg-surface-bg p-2">
      <div className="flex min-w-0 flex-1 flex-col">
        <AuthBrandHero headline={heroHeadline} className="mx-auto w-full max-w-106 lg:hidden" />
        <div className="hidden px-10 pt-8 lg:block">
          <BrandLockup />
        </div>
        <div className="flex flex-1 justify-center py-2 lg:items-center lg:px-10 lg:py-8">
          <AuthCard className="h-fit">
            <main className="flex justify-center">
              <div className="w-90 max-w-full">{children}</div>
            </main>
            <footer className="mt-5 border-border-default border-t pt-4 text-balance text-center text-small text-text-tertiary">
              {footer}
            </footer>
          </AuthCard>
        </div>
      </div>
      <div className="hidden w-1/2 shrink-0 lg:flex xl:w-180">{panel}</div>
    </div>
  );
}
