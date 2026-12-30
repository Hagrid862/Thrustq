import type { Metadata } from 'next';
import { ErrorPage } from '../components/error-page';
import { StandalonePage } from '../components/standalone-page';

export const metadata: Metadata = { title: 'Not found' };

/** Every unknown URL and every `notFound()`. Inside the app shell, its route group gets its own copy. */
export default function NotFound() {
  return (
    <StandalonePage>
      <ErrorPage framed kind="not-found" />
    </StandalonePage>
  );
}
