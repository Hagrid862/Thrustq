import type { ReactNode } from 'react';
import { AuthBrandPanel } from './auth-brand-panel';
import { AuthLayout } from './auth-layout';
import { AuthProductPreview } from './auth-product-preview';
import { signInHeadline } from './sign-in-layout';

type Props = {
  /** The signed-in address, so a person on the wrong one notices before creating anything. */
  email: string;
  children: ReactNode;
};

/** The frame of `[WS-CREATE]`: the auth split layout, continuing from the sign-in screens. */
export function FirstRunLayout({ email, children }: Props) {
  return (
    <AuthLayout
      heroHeadline={signInHeadline}
      footer={
        <>
          Signed in as <span className="wrap-anywhere">{email}</span>.
        </>
      }
      panel={
        <AuthBrandPanel
          className="flex-1"
          changelog="Your first team and its Triage project come with the workspace"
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
