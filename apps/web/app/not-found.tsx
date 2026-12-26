import type { Metadata } from 'next';
import { BrandLockup } from '../components/brand-lockup';
import { ErrorPage } from '../components/error-page';

export const metadata: Metadata = { title: 'Not found' };

/** Every unknown URL and every `notFound()`. Inside the app shell, its route group gets its own copy. */
export default function NotFound() {
  return (
    // The lockup stands where it does on the other dead ends (a broken invitation or email link).
    <div className="flex min-h-dvh flex-col">
      <div className="px-16 pt-16 lg:px-48 lg:pt-40">
        <BrandLockup />
      </div>
      <main className="flex flex-1 items-center justify-center">
        <ErrorPage kind="not-found" />
      </main>
    </div>
  );
}
