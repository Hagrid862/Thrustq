import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Sign in · Thrustq' };

/**
 * Placeholder, so the redirect of a signed-out visitor has somewhere to land. #173 replaces it with the real
 * screen, and #174 returns the person to `safeReturnTo(returnTo)` after sign-in (lib/auth/return-to.ts).
 */
export default function SignInPage() {
  return (
    <main className="p-24">
      <h1 className="text-section text-text-primary">Sign in</h1>
      <p className="text-body text-text-secondary">Sign-in is not built yet.</p>
    </main>
  );
}
