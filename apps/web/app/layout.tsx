import type { Metadata, Viewport } from 'next';
import { cookies } from 'next/headers';
import type { ReactNode } from 'react';
import '@fontsource-variable/inter/opsz.css';
import './globals.css';
import { InputModality } from '../components/input-modality';
import { ThemeSync } from '../components/theme-sync';
import { ToastViewport } from '../components/toast-viewport';
import { parseThemeChoice, THEME_COOKIE, themeColorMetas } from '../lib/theme';

// Every page is rendered per request: the Content Security Policy has a fresh nonce for each one (proxy.ts), and Next.js
// can only put it on the scripts it renders then. A prerendered page would be sent without nonces, and its scripts blocked.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Thrustq',
  // Added to the home screen (`app/manifest.ts`): iOS reads these, not the manifest, for the name.
  applicationName: 'Thrustq',
  appleWebApp: { title: 'Thrustq' },
};

/** The theme the person chose (#699), from its cookie, so the first paint is already in it. */
const chosenTheme = async () => parseThemeChoice((await cookies()).get(THEME_COOKIE)?.value);

export async function generateViewport(): Promise<Viewport> {
  return {
    colorScheme: 'dark light',
    themeColor: themeColorMetas(await chosenTheme()),
    // Phones: the keyboard shrinks the layout, so the bottom sheets (pickers) stay above it, 8 px clear (components.md).
    interactiveWidget: 'resizes-content',
  };
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  const theme = await chosenTheme();
  return (
    // `ThemeSync` may change the attribute before React has hydrated a page kept from before the choice.
    <html lang="en" data-theme={theme === 'system' ? undefined : theme} suppressHydrationWarning>
      <body>
        {children}
        <ThemeSync />
        <InputModality />
        {/* Once, at the root, always mounted: its live regions must exist before a toast arrives (components.md, toast). */}
        <ToastViewport />
      </body>
    </html>
  );
}
