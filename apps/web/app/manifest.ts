import type { MetadataRoute } from 'next';
import { themeColors } from '../lib/theme';

/**
 * The web app manifest (#699): Thrustq can be installed and then opens in a window of its own. `/` sends the person on
 * to their workspace; offline the shell worker does (`lib/offline/worker.ts`). The icons are our own: the lines of
 * `brand/mark` on the accent square; `app/icon.svg` and `app/apple-icon.png` are the same drawing.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: 'Thrustq',
    short_name: 'Thrustq',
    description: 'Issue tracking for small teams',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: themeColors.dark,
    theme_color: themeColors.dark,
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
