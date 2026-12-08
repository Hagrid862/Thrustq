import { notFound } from 'next/navigation';

/**
 * Any address under a workspace that no page claims. Next shows only the root Not found for unmatched
 * addresses, so this catch-all hands them to `[workspace]/not-found.tsx`, which keeps the shell.
 */
export default function UnknownPage() {
  notFound();
}
