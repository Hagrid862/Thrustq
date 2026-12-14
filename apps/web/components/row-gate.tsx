'use client';

import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import type { RowPresence } from '../lib/sync/use-row-presence';

type Props = {
  presence: RowPresence;
  /** Shown while the row may still come: skeleton rows, or nothing. */
  loading?: ReactNode;
  children: ReactNode;
};

/**
 * Renders a page's content only while its row is there (`useRowPresence`). A missing row, including one a pull
 * purged while the person looked at it, ends in the shell's Not found (`notFound()`), the same page for a missing
 * row and for lost access, so nothing leaks (components.md, `error/page`).
 */
export function RowGate({ presence, loading = null, children }: Props) {
  if (presence === 'missing') notFound();
  if (presence === 'loading') return <>{loading}</>;
  return <>{children}</>;
}
