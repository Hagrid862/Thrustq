import type { Metadata } from 'next';
import { ErrorPage } from '../components/error-page';

export const metadata: Metadata = { title: 'Not found' };

/** Every unknown URL and every `notFound()`. Inside the app shell, its route group gets its own copy. */
export default function NotFound() {
  return (
    <main className="flex min-h-dvh items-center justify-center">
      <ErrorPage kind="not-found" />
    </main>
  );
}
