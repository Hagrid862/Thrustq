import { IconMapSearch } from '@tabler/icons-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { AuthBrandPanel } from '../components/auth-brand-panel';
import { AuthFailure, deadEndAction } from '../components/auth-failure';
import { AuthHeading } from '../components/auth-heading';
import { AuthLayout } from '../components/auth-layout';
import { AuthProductPreview } from '../components/auth-product-preview';
import { buttonBase, buttonTones } from '../components/button';
import { signInHeadline } from '../components/sign-in-layout';
import { cx } from '../lib/cx';

export const metadata: Metadata = { title: 'Not found' };

/** Every unknown URL and every `notFound()`. Inside the app shell, its route group gets its own copy. */
export default function NotFound() {
  return (
    // The same frame as the other dead ends (a broken invitation or email link).
    <AuthLayout
      heroHeadline={signInHeadline}
      footer={null}
      panel={
        <AuthBrandPanel
          className="flex-1"
          changelog="Press ⌘K or Ctrl K to open the command menu"
          headline={signInHeadline}
          body="Thrustq keeps your team's issues on this device, so every view opens at once and keeps working offline."
          preview={<AuthProductPreview />}
        />
      }
    >
      <AuthFailure icon={IconMapSearch} footnote={false}>
        <AuthHeading body="This page doesn't exist, or you don't have access to it.">Not found</AuthHeading>
        <Link href="/" className={cx(buttonBase, deadEndAction, buttonTones.primary.enabled)}>
          Go to My issues
        </Link>
      </AuthFailure>
    </AuthLayout>
  );
}
