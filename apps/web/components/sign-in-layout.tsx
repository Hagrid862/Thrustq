import { SIGN_IN_EXPIRES_IN_MINUTES } from '@thrustq/shared';
import type { ReactNode } from 'react';
import { AuthBrandPanel } from './auth-brand-panel';
import { AuthLayout } from './auth-layout';
import { AuthProductPreview } from './auth-product-preview';

export const signInHeadline = 'Issue tracking at the speed of your keyboard';

/**
 * The pill on top of the panel: a fact about the step, true on a public page today (prototypes.md, #29, point 11). Not a feature
 * that isn't built yet.
 */
export const signInChangelog = 'No password: one email brings a sign-in link and code';

/**
 * The frame of `[SIGNIN]` and `[SIGNIN-CONFIRM]`: `AuthLayout` with the product panel, the phone hero and the footer
 * line. Both pages render it, so they can't drift apart.
 */
export function SignInLayout({ children }: { children: ReactNode }) {
  return (
    <AuthLayout
      heroHeadline={signInHeadline}
      footer={`No password needed. The link and code work for ${SIGN_IN_EXPIRES_IN_MINUTES} minutes.`}
      panel={
        <AuthBrandPanel
          className="flex-1"
          changelog={signInChangelog}
          headline={signInHeadline}
          body="Thrustq keeps your team's issues on this device, so every view opens at once and keeps working offline."
          preview={<AuthProductPreview />}
        />
      }
    >
      {children}
    </AuthLayout>
  );
}
