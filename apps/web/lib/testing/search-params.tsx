/**
 * Tests only: a stand-in for `next/navigation`'s `useSearchParams` that follows the real address, which is what the
 * filters write to (`history.replaceState`). Use it in the factory of `vi.mock('next/navigation', …)`.
 *
 *   vi.mock('next/navigation', async () => (await import('../lib/testing/search-params')).navigationMock());
 */
import { useSyncExternalStore } from 'react';

const EVENT = 'thrustq:test-url';
let patched = false;

/** Makes `history.replaceState` and `pushState` tell the hooks below that the address changed, as Next.js does. */
function patchHistory() {
  if (patched) return;
  patched = true;
  for (const method of ['replaceState', 'pushState'] as const) {
    const original = window.history[method].bind(window.history);
    window.history[method] = (...args: Parameters<History['replaceState']>) => {
      original(...args);
      window.dispatchEvent(new Event(EVENT));
    };
  }
}

function subscribe(onChange: () => void) {
  patchHistory();
  window.addEventListener(EVENT, onChange);
  return () => window.removeEventListener(EVENT, onChange);
}

const search = () => window.location.search;

export function useSearchParams(): URLSearchParams {
  const text = useSyncExternalStore(subscribe, search, () => '');
  return new URLSearchParams(text);
}

/** The module the mocked `next/navigation` returns: the pieces of it the pages use, with the real address. */
export function navigationMock(extra: Record<string, unknown> = {}) {
  return {
    useSearchParams,
    usePathname: () => window.location.pathname,
    useParams: () => ({ workspace: 'acme' }),
    useRouter: () => ({ push: () => {}, replace: () => {} }),
    ...extra,
  };
}
