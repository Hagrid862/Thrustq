import type { ReactNode } from 'react';

/**
 * Every page that needs a session lives under this route group. This is where the session gate goes when
 * `GET /api/auth/me` exists (#82): wrap `children` in `SessionGate` (lib/auth/session-gate.tsx) with a check
 * that calls it. No page has to move for that.
 */
export default function SignedInLayout({ children }: { children: ReactNode }) {
  return children;
}
