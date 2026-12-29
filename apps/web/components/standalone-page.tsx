import type { ComponentPropsWithRef } from 'react';
import { AuthCard } from './auth-card';
import { BrandLockup } from './brand-lockup';

/**
 * A page that is one card in the middle of the window: not found, the app error, a local copy that can't be shown.
 * The lockup sits where the sign-in screens have it. Other attributes go to `main`.
 */
export function StandalonePage({ children, ...rest }: Omit<ComponentPropsWithRef<'main'>, 'className'>) {
  return (
    <div className="flex min-h-dvh flex-col bg-surface-bg p-2">
      <div className="px-2 pt-2 lg:px-10 lg:pt-8">
        <BrandLockup />
      </div>
      <main className="flex flex-1 flex-col items-center justify-center py-8" {...rest}>
        <AuthCard>{children}</AuthCard>
      </main>
    </div>
  );
}
