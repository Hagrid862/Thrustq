import type { ReactNode } from 'react';
import { SessionGate } from '../../lib/auth/session-gate';

/**
 * Every page that needs a session lives under this route group. `SessionGate` asks `GET /api/auth/me` once the page
 * is open; without a valid session that answers 401, and the API client sends the person to sign-in with this page
 * as `returnTo`.
 */
export default function SignedInLayout({ children }: { children: ReactNode }) {
  return <SessionGate>{children}</SessionGate>;
}
