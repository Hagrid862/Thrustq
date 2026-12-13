import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import '@fontsource-variable/inter/opsz.css';
import './globals.css';
import { ToastViewport } from '../components/toast-viewport';

export const metadata: Metadata = { title: 'Thrustq' };
export const viewport: Viewport = { colorScheme: 'dark light' };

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
