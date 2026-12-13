import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import '@fontsource-variable/inter/opsz.css';
import './globals.css';
import { ToastViewport } from '../components/toast-viewport';

// Every page is rendered per request: the Content Security Policy has a fresh nonce for each one (proxy.ts), and Next.js
// can only put it on the scripts it renders then. A prerendered page would be sent without nonces, and its scripts blocked.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Thrustq' };
export const viewport: Viewport = {
  colorScheme: 'dark light',
  // Phones: the keyboard shrinks the layout, so the bottom sheets (pickers) stay above it, 8 px clear (components.md).
  interactiveWidget: 'resizes-content',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        {children}
        {/* Once, at the root, always mounted: its live regions must exist before a toast arrives (components.md, toast). */}
        <ToastViewport />
      </body>
    </html>
  );
}
